import type { Express } from "express";
import { createServer, type Server } from "http";
import { db, databaseConfigured } from "./db";
import { services, serviceCoverage, zipCodeWaitlist, providers, providerServices, zipCodes } from "@shared/schema";
import { eq, and, sql, inArray } from "drizzle-orm";
import { findZipCodesWithinRadiusWithDistances } from "./utils/proximity";
import { localServices, lookupLocalZip, nearbyLocalZips } from "./local-preview";
import Stripe from "stripe";

if (!process.env.STRIPE_SECRET_KEY) {
  if (databaseConfigured) {
    throw new Error('Missing required Stripe secret: STRIPE_SECRET_KEY');
  }
  console.warn("STRIPE_SECRET_KEY is not set. Local preview can load signup, but payment is unavailable.");
}

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || "sk_test_local_preview_placeholder", {
  apiVersion: "2025-09-30.clover",
});

function parseServiceIds(query: { serviceId?: unknown; serviceIds?: unknown }) {
  const raw = String(query.serviceIds || query.serviceId || "");
  const ids = raw.split(",")
    .map((value) => parseInt(value.trim(), 10))
    .filter((value) => Number.isInteger(value) && value > 0);
  return ids.filter((value, index) => ids.indexOf(value) === index);
}

export async function registerRoutes(app: Express): Promise<Server> {
  
  // Search for providers by zip code and service type
  app.get("/api/search", async (req, res) => {
    try {
      const { zipCode, serviceType } = req.query;

      if (!zipCode || !serviceType) {
        return res.status(400).json({ error: "zipCode and serviceType are required" });
      }

      // Find the service by value (URL-friendly name)
      const [service] = await db
        .select()
        .from(services)
        .where(eq(services.value, serviceType as string));

      if (!service) {
        return res.status(404).json({ error: "Service not found" });
      }

      // Find all zip codes within 10 miles
      const nearbyZips = await findZipCodesWithinRadiusWithDistances(zipCode as string, 10);
      const zipCodeList = nearbyZips.map(z => z.zipCode);

      if (zipCodeList.length === 0) {
        return res.json({ providers: [], searchZipCode: zipCode });
      }

      // Find all active providers covering these zip codes for this service
      const providersData = await db
        .select({
          providerId: providers.id,
          companyName: providers.companyName,
          contactName: providers.contactName,
          email: providers.email,
          phone: providers.phone,
          zipCode: serviceCoverage.zipCode,
        })
        .from(serviceCoverage)
        .innerJoin(providerServices, eq(serviceCoverage.providerServiceId, providerServices.id))
        .innerJoin(providers, eq(providerServices.providerId, providers.id))
        .where(
          and(
            eq(providerServices.serviceId, service.id),
            inArray(serviceCoverage.zipCode, zipCodeList),
            eq(serviceCoverage.isActive, true),
            eq(providers.status, 'active') // Only show providers who have completed payment
          )
        );

      // Group by provider and add distance info
      const providerMap = new Map();
      
      for (const pd of providersData) {
        if (!providerMap.has(pd.providerId)) {
          // Find the closest zip code for this provider
          const providerZipData = nearbyZips.find(z => z.zipCode === pd.zipCode);
          
          providerMap.set(pd.providerId, {
            id: pd.providerId,
            companyName: pd.companyName,
            contactName: pd.contactName,
            email: pd.email,
            phone: pd.phone,
            distance: providerZipData?.distance || 0,
            city: providerZipData?.city || '',
            state: providerZipData?.state || '',
            coverageZipCodes: [pd.zipCode]
          });
        } else {
          // Add additional zip code coverage
          const existing = providerMap.get(pd.providerId);
          existing.coverageZipCodes.push(pd.zipCode);
          
          // Update distance if this zip is closer
          const providerZipData = nearbyZips.find(z => z.zipCode === pd.zipCode);
          if (providerZipData && providerZipData.distance < existing.distance) {
            existing.distance = providerZipData.distance;
            existing.city = providerZipData.city;
            existing.state = providerZipData.state;
          }
        }
      }

      // Convert to array, sort by distance, and limit to top 3 closest providers
      const results = Array.from(providerMap.values())
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 3); // Return maximum of 3 providers - the closest ones

      res.json({
        providers: results,
        searchZipCode: zipCode,
        serviceName: service.name,
        radiusMiles: 10,
        nearbyZipCodes: nearbyZips.length
      });
    } catch (error) {
      console.error("Error searching for providers:", error);
      res.status(500).json({ error: "Failed to search for providers" });
    }
  });

  // Serve GeoJSON files with correct content-type
  app.get("/api/geojson/:filename", async (req, res) => {
    try {
      const { filename } = req.params;
      
      // Validate filename to prevent directory traversal
      if (!/^[a-z_]+\.min\.json$/.test(filename)) {
        return res.status(400).json({ error: "Invalid filename" });
      }

      const fs = await import('fs/promises');
      const path = await import('path');
      const filePath = path.resolve(process.cwd(), 'public', 'geojson', filename);
      
      try {
        const data = await fs.readFile(filePath, 'utf-8');
        res.setHeader('Content-Type', 'application/json');
        res.send(data);
      } catch (error) {
        res.status(404).json({ error: "GeoJSON file not found" });
      }
    } catch (error) {
      console.error("Error serving GeoJSON:", error);
      res.status(500).json({ error: "Failed to serve GeoJSON" });
    }
  });

  // Get all available services
  app.get("/api/services", async (req, res) => {
    try {
      if (!databaseConfigured) {
        return res.json(localServices());
      }
      const allServices = await db.select().from(services).orderBy(services.name);
      res.json(allServices);
    } catch (error) {
      console.error("Error fetching services:", error);
      res.status(500).json({ error: "Failed to fetch services" });
    }
  });

  // Validate zip code exists in database
  app.get("/api/validate-zip", async (req, res) => {
    try {
      const { zip } = req.query;

      if (!zip || typeof zip !== 'string' || zip.length !== 5) {
        return res.status(400).json({ valid: false, error: "Invalid zip code format" });
      }

      if (!databaseConfigured) {
        const zipData = lookupLocalZip(zip);
        if (!zipData) {
          return res.json({ valid: false, error: "Zip code not found in our database" });
        }
        return res.json({ valid: true, city: zipData.city, state: zipData.state });
      }

      const [zipData] = await db
        .select()
        .from(zipCodes)
        .where(eq(zipCodes.zipCode, zip))
        .limit(1);

      if (!zipData) {
        return res.json({ valid: false, error: "Zip code not found in our database" });
      }

      res.json({ valid: true, city: zipData.city, state: zipData.state });
    } catch (error) {
      console.error("Error validating zip code:", error);
      res.status(500).json({ valid: false, error: "Failed to validate zip code" });
    }
  });

  // Get nearby zip codes with capacity info for service-area selection
  app.get("/api/nearby-zips", async (req, res) => {
    try {
      const { centerZip, radiusMiles = 25 } = req.query;
      const serviceIds = parseServiceIds(req.query);

      if (!centerZip || serviceIds.length === 0) {
        return res.status(400).json({ error: "centerZip and serviceId are required" });
      }

      // Validate and coerce inputs
      const radiusMilesNum = Math.max(1, Math.min(100, Number(radiusMiles) || 25));

      if (!databaseConfigured) {
        const preview = nearbyLocalZips(String(centerZip), radiusMilesNum);
        if (!preview) {
          return res.status(404).json({ error: "Center zip code not found" });
        }
        return res.json(preview);
      }

      // Get center zip coordinates
      const [centerZipData] = await db
        .select()
        .from(zipCodes)
        .where(eq(zipCodes.zipCode, centerZip as string))
        .limit(1);

      if (!centerZipData) {
        return res.status(404).json({ error: "Center zip code not found" });
      }

      const { latitude: centerLat, longitude: centerLon } = centerZipData;

      // Calculate nearby zips using Haversine formula
      // Use LEAST/GREATEST to clamp acos argument to [-1, 1] to prevent NaN errors
      const distanceFormula = sql<number>`(
        3959 * acos(
          LEAST(1, GREATEST(-1,
            cos(radians(${centerLat})) *
            cos(radians(${zipCodes.latitude})) *
            cos(radians(${zipCodes.longitude}) - radians(${centerLon})) +
            sin(radians(${centerLat})) *
            sin(radians(${zipCodes.latitude}))
          ))
        )
      )`;

      const nearbyZips = await db
        .select({
          zipCode: zipCodes.zipCode,
          city: zipCodes.city,
          state: zipCodes.state,
          latitude: zipCodes.latitude,
          longitude: zipCodes.longitude,
          distance: distanceFormula
        })
        .from(zipCodes)
        .where(sql`${distanceFormula} <= ${radiusMilesNum}`)
        .orderBy(distanceFormula);

      // Batch query: Get capacity info for all nearby zips in a single query
      const zipCodeList = nearbyZips.map(z => z.zipCode);
      
      if (zipCodeList.length === 0) {
        return res.json({
          centerZip: centerZipData,
          radiusMiles: radiusMilesNum,
          zipCodes: []
        });
      }

      const capacityCounts = await db
        .select({
          zipCode: serviceCoverage.zipCode,
          serviceId: providerServices.serviceId,
          count: sql<number>`count(*)`
        })
        .from(serviceCoverage)
        .innerJoin(providerServices, eq(serviceCoverage.providerServiceId, providerServices.id))
        .innerJoin(providers, eq(providerServices.providerId, providers.id))
        .where(
          and(
            inArray(serviceCoverage.zipCode, zipCodeList),
            inArray(providerServices.serviceId, serviceIds),
            eq(serviceCoverage.isActive, true),
            eq(providers.subscriptionStatus, 'active')
          )
        )
        .groupBy(serviceCoverage.zipCode, providerServices.serviceId);

      // A ZIP is limited by the selected service that already has the most providers.
      const capacityMap = new Map<string, number>();
      for (const row of capacityCounts) {
        const previous = capacityMap.get(row.zipCode) || 0;
        capacityMap.set(row.zipCode, Math.max(previous, Number(row.count)));
      }

      // Merge capacity data with zip codes
      const zipCodesWithCapacity = nearbyZips.map(zip => {
        const currentCount = capacityMap.get(zip.zipCode) || 0;
        const isFull = currentCount >= 3;
        const availableSlots = Math.max(0, 3 - currentCount);

        return {
          ...zip,
          currentCount,
          isFull,
          availableSlots,
          maxCount: 3
        };
      });

      res.json({
        centerZip: centerZipData,
        radiusMiles: radiusMilesNum,
        zipCodes: zipCodesWithCapacity
      });
    } catch (error) {
      console.error("Error fetching nearby zips:", error);
      res.status(500).json({ error: "Failed to fetch nearby zip codes" });
    }
  });

  // Check zip code capacity for a specific service
  app.get("/api/check-zip-capacity", async (req, res) => {
    try {
      const { zipCode, serviceId } = req.query;

      if (!zipCode || !serviceId) {
        return res.status(400).json({ error: "zipCode and serviceId are required" });
      }

      // Count active providers for this service-zip combination
      const result = await db
        .select({ count: sql<number>`count(*)` })
        .from(serviceCoverage)
        .innerJoin(providerServices, eq(serviceCoverage.providerServiceId, providerServices.id))
        .where(
          and(
            eq(serviceCoverage.zipCode, zipCode as string),
            eq(providerServices.serviceId, parseInt(serviceId as string)),
            eq(serviceCoverage.isActive, true)
          )
        );

      const currentCount = Number(result[0]?.count || 0);
      const isFull = currentCount >= 3;

      res.json({
        isFull,
        currentCount,
        maxCount: 3,
        availableSlots: Math.max(0, 3 - currentCount)
      });
    } catch (error) {
      console.error("Error checking zip capacity:", error);
      res.status(500).json({ error: "Failed to check capacity" });
    }
  });

  // Add to waitlist when zip code is full
  app.post("/api/waitlist", async (req, res) => {
    try {
      const { zipCode, serviceId, providerServiceId } = req.body;

      if (!zipCode || !serviceId) {
        return res.status(400).json({ error: "zipCode and serviceId are required" });
      }

      // For now, just acknowledge the waitlist request
      // In a real implementation, we'd store the provider's info and notify them when space opens
      res.json({
        success: true,
        message: `Added to waitlist for zip code ${zipCode}`
      });
    } catch (error) {
      console.error("Error adding to waitlist:", error);
      res.status(500).json({ error: "Failed to add to waitlist" });
    }
  });

  // Create Stripe subscription with embedded payment (replaces checkout session)
  app.post("/api/create-subscription", async (req, res) => {
    try {
      const {
        providerId,
        amount, // Monthly amount in dollars
        isPromotionalPricing,
        email,
        companyName
      } = req.body;

      if (!providerId || !amount || !email) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      // Create or retrieve Stripe customer
      const customers = await stripe.customers.list({
        email: email,
        limit: 1
      });

      let customerId: string;
      if (customers.data.length > 0) {
        customerId = customers.data[0].id;
      } else {
        const customer = await stripe.customers.create({
          email: email,
          name: companyName,
          metadata: {
            providerId: providerId.toString()
          }
        });
        customerId = customer.id;
      }

      // Create price based on pricing plan
      // Note: Amount is already calculated correctly on frontend:
      // - For promotional: monthlyCost * 6 (6 months paid annually)
      // - For monthly: monthlyCost (monthly subscription)
      let priceId: string;
      
      if (isPromotionalPricing) {
        // 1-year commitment with 6 months free (50% discount)
        // Amount is already the annual charge (6 months worth)
        const price = await stripe.prices.create({
          currency: 'usd',
          product_data: {
            name: '1 Year Service Provider Subscription',
            metadata: {
              description: '6 months free promotion - Q1 & Q3 free, Q2 & Q4 paid'
            }
          },
          unit_amount: Math.round(amount * 100), // Convert to cents
          recurring: {
            interval: 'year',
          },
        });
        priceId = price.id;
      } else {
        // Monthly subscription - amount is monthly charge
        const price = await stripe.prices.create({
          currency: 'usd',
          product_data: {
            name: 'Monthly Service Provider Subscription',
            metadata: {
              description: 'Month-to-month service coverage'
            }
          },
          unit_amount: Math.round(amount * 100), // Convert to cents
          recurring: {
            interval: 'month',
          },
        });
        priceId = price.id;
      }

      // Create standalone PaymentIntent for the subscription amount
      // This avoids issues with Stripe's subscription invoice payment intent creation
      const paymentIntent = await stripe.paymentIntents.create({
        amount: Math.round(amount * 100), // Convert to cents
        currency: 'usd',
        customer: customerId,
        payment_method_types: ['card'],
        metadata: {
          providerId: providerId.toString(),
          isPromotionalPricing: isPromotionalPricing ? 'true' : 'false',
          subscriptionType: isPromotionalPricing ? 'annual_promotional' : 'monthly',
        },
        description: isPromotionalPricing 
          ? `1-Year Subscription (6 months paid, Q1 & Q3 free)`
          : `Monthly Subscription`,
      });

      console.log("PaymentIntent created:", paymentIntent.id);

      // Update provider with customer ID and pending payment status
      await db.update(providers)
        .set({
          stripeCustomerId: customerId,
          subscriptionStatus: 'incomplete', // Will be updated to 'active' when payment succeeds
        })
        .where(eq(providers.id, providerId));

      const clientSecret = paymentIntent.client_secret;
      
      if (!clientSecret) {
        console.error("Failed to get client secret from PaymentIntent");
        throw new Error("Failed to get client secret");
      }

      console.log("Client secret obtained successfully");

      res.json({ 
        paymentIntentId: paymentIntent.id,
        clientSecret: clientSecret,
        customerId: customerId
      });
    } catch (error) {
      console.error("Error creating subscription:", error);
      res.status(500).json({ error: "Failed to create subscription" });
    }
  });

  // Stripe webhook handler for subscription events
  app.post("/api/stripe-webhook", async (req, res) => {
    const sig = req.headers['stripe-signature'] as string;
    
    let event;
    try {
      // In production, you would verify the webhook signature
      event = req.body;
    } catch (err) {
      console.error("Webhook signature verification failed:", err);
      return res.status(400).send(`Webhook Error: ${err}`);
    }

    // Handle the event
    switch (event.type) {
      case 'checkout.session.completed':
        const session = event.data.object;
        const providerId = parseInt(session.metadata.providerId);
        const subscriptionId = session.subscription;
        const customerId = session.customer;

        // Update provider with Stripe customer and subscription IDs
        await db.update(providers)
          .set({
            stripeCustomerId: customerId as string,
            stripeSubscriptionId: subscriptionId as string,
            subscriptionStatus: 'active',
            subscriptionStartDate: new Date(),
          })
          .where(eq(providers.id, providerId));
        
        console.log(`Provider ${providerId} subscription activated`);
        break;

      case 'payment_intent.succeeded':
        // Handle successful embedded payment
        const paymentIntent = event.data.object;
        
        // Get providerId from metadata
        const providerIdFromPayment = paymentIntent.metadata?.providerId;
        
        if (providerIdFromPayment) {
          const provId = parseInt(providerIdFromPayment);
          
          // Update provider status to active
          await db.update(providers)
            .set({
              subscriptionStatus: 'active',
              subscriptionStartDate: new Date(),
            })
            .where(eq(providers.id, provId));
          
          console.log(`✅ Provider ${provId} payment succeeded - subscription activated`);
        } else {
          console.log('⚠️ payment_intent.succeeded event received but no providerId in metadata');
        }
        break;

      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        const subscription = event.data.object;
        const customer = subscription.customer;
        
        // Find provider by customer ID
        const [provider] = await db
          .select()
          .from(providers)
          .where(eq(providers.stripeCustomerId, customer as string));

        if (provider) {
          await db.update(providers)
            .set({
              subscriptionStatus: subscription.status,
            })
            .where(eq(providers.id, provider.id));
          
          console.log(`Provider ${provider.id} subscription status: ${subscription.status}`);
        }
        break;

      default:
        console.log(`Unhandled event type ${event.type}`);
    }

    res.json({ received: true });
  });

  // Complete provider registration
  app.post("/api/register", async (req, res) => {
    try {
      const {
        companyName,
        contactName,
        email,
        phone,
        addressStreet,
        addressCity,
        addressZip,
        serviceZipCodes, // Array of { serviceId, zipCodes[] }
        isPromotionalPricing
      } = req.body;

      // Validate required fields
      if (!companyName || !contactName || !email || !phone || !addressStreet || !addressCity || !addressZip || !serviceZipCodes) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      // Validate no PO Box
      const poBoxPattern = /\b(p\.?\s*o\.?|post\s+office)\s*(box|bin)?\b/i;
      if (poBoxPattern.test(addressStreet)) {
        return res.status(400).json({ error: "PO Boxes are not allowed. Please provide a physical street address." });
      }

      // Check if in beta mode (no payment required)
      const isBetaMode = process.env.BETA_MODE === 'true';

      // Wrap entire registration in a transaction to prevent race conditions
      const result = await db.transaction(async (tx) => {
        // Create provider
        const [provider] = await tx.insert(providers).values({
          companyName,
          contactName,
          email,
          phone,
          addressStreet,
          addressCity,
          addressZip,
          status: isBetaMode ? 'pending_payment' : 'pending_payment', // Will be 'active' after payment
          isPromotionalPricing: isPromotionalPricing || false,
          subscriptionStatus: isBetaMode ? null : 'pending' // Will be updated after Stripe payment
        }).returning();

        // Create provider services and coverage
        for (const serviceData of serviceZipCodes) {
          // Create provider-service relationship
          const [providerService] = await tx.insert(providerServices).values({
            providerId: provider.id,
            serviceId: serviceData.serviceId
          }).returning();

          // Add zip code coverage for this service
          for (const zipCode of serviceData.zipCodes) {
            // Use PostgreSQL advisory lock to serialize access per (serviceId, zipCode)
            // This prevents race conditions even when no rows exist yet
            // Lock ID calculation: (serviceId * 100000) + zipCode
            // Assumption: serviceId < 100,000 and zipCode is a 5-digit number (max 99999)
            // This ensures unique lock IDs for each (service, zip) combination
            // Example: serviceId=5, zipCode=90210 → lockId = 590210
            const lockId = (serviceData.serviceId * 100000) + parseInt(zipCode);
            
            // Acquire advisory lock for this (service, zip) combination
            // This blocks concurrent transactions, preventing them from bypassing the 3-provider limit
            await tx.execute(sql`SELECT pg_advisory_xact_lock(${lockId})`);

            // Now count existing providers for this service+zip
            const existingCoverage = await tx
              .select({
                id: serviceCoverage.id,
                providerServiceId: serviceCoverage.providerServiceId
              })
              .from(serviceCoverage)
              .innerJoin(providerServices, eq(serviceCoverage.providerServiceId, providerServices.id))
              .where(
                and(
                  eq(serviceCoverage.zipCode, zipCode),
                  eq(providerServices.serviceId, serviceData.serviceId),
                  eq(serviceCoverage.isActive, true)
                )
              );

            const currentCount = existingCoverage.length;

            if (currentCount < 3) {
              // Add coverage - unique constraint prevents duplicates
              await tx.insert(serviceCoverage).values({
                providerServiceId: providerService.id,
                zipCode,
                isActive: true
              });
            } else {
              // Add to waitlist
              await tx.insert(zipCodeWaitlist).values({
                providerServiceId: providerService.id,
                zipCode,
                notified: false
              });
            }
          }
        }

        return { providerId: provider.id };
      });

      res.json({
        success: true,
        providerId: result.providerId,
        isBetaMode,
        message: isBetaMode 
          ? "Registration successful! You'll receive payment instructions when we launch." 
          : "Registration successful. Proceed to payment."
      });
    } catch (error) {
      console.error("Error registering provider:", error);
      
      // Handle database constraint violations
      if (error instanceof Error) {
        // Check for unique constraint violations (Postgres error code 23505)
        if (error.message.includes('unique') || error.message.includes('23505')) {
          return res.status(409).json({ 
            error: "This provider has already registered for this service or zip code combination. Please contact support if you need to modify your registration." 
          });
        }
        
        // Check for foreign key violations
        if (error.message.includes('foreign key') || error.message.includes('23503')) {
          return res.status(422).json({ 
            error: "Invalid service or zip code. Please ensure you selected valid options." 
          });
        }
      }
      
      res.status(500).json({ error: "Failed to complete registration. Please try again or contact support." });
    }
  });

  // Lookup provider by email (for activation flow)
  app.get("/api/provider-by-email", async (req, res) => {
    try {
      const { email } = req.query;

      if (!email) {
        return res.status(400).json({ error: "Email is required" });
      }

      // Find provider with pending payment status
      const [provider] = await db
        .select()
        .from(providers)
        .where(
          and(
            eq(providers.email, email as string),
            eq(providers.status, 'pending_payment')
          )
        );

      if (!provider) {
        return res.status(404).json({ 
          error: "No pending registration found for this email. Either you've already activated or haven't registered yet." 
        });
      }

      // Get provider's services and zip codes
      const providerServicesData = await db
        .select({
          serviceId: providerServices.serviceId,
          serviceName: services.name,
          zipCodes: sql<string[]>`array_agg(DISTINCT ${serviceCoverage.zipCode})`
        })
        .from(providerServices)
        .innerJoin(services, eq(providerServices.serviceId, services.id))
        .innerJoin(serviceCoverage, eq(serviceCoverage.providerServiceId, providerServices.id))
        .where(eq(providerServices.providerId, provider.id))
        .groupBy(providerServices.serviceId, services.name);

      // Calculate total zip codes
      const allZipCodes = new Set();
      providerServicesData.forEach(ps => {
        ps.zipCodes.forEach(zip => allZipCodes.add(zip));
      });

      res.json({
        provider: {
          id: provider.id,
          companyName: provider.companyName,
          contactName: provider.contactName,
          email: provider.email,
          addressStreet: provider.addressStreet,
          addressCity: provider.addressCity,
          addressZip: provider.addressZip,
          isPromotionalPricing: provider.isPromotionalPricing
        },
        services: providerServicesData,
        totalServices: providerServicesData.length,
        totalZipCodes: allZipCodes.size
      });
    } catch (error) {
      console.error("Error looking up provider:", error);
      res.status(500).json({ error: "Failed to lookup provider" });
    }
  });

  // Activate provider account with payment
  app.post("/api/activate-payment", async (req, res) => {
    try {
      const {
        providerId,
        amount, // Monthly or annual amount calculated on frontend
        email,
        companyName
      } = req.body;

      if (!providerId || !amount || !email) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      // Verify provider exists and is pending payment
      const [provider] = await db
        .select()
        .from(providers)
        .where(
          and(
            eq(providers.id, providerId),
            eq(providers.status, 'pending_payment')
          )
        );

      if (!provider) {
        return res.status(404).json({ error: "Provider not found or already activated" });
      }

      // Create or retrieve Stripe customer
      const customers = await stripe.customers.list({
        email: email,
        limit: 1
      });

      let customerId: string;
      if (customers.data.length > 0) {
        customerId = customers.data[0].id;
      } else {
        const customer = await stripe.customers.create({
          email: email,
          name: companyName,
          metadata: {
            providerId: providerId.toString()
          }
        });
        customerId = customer.id;
      }

      // Create PaymentIntent for activation
      const paymentIntent = await stripe.paymentIntents.create({
        amount: Math.round(amount * 100), // Convert to cents
        currency: 'usd',
        customer: customerId,
        payment_method_types: ['card'],
        metadata: {
          providerId: providerId.toString(),
          activationPayment: 'true',
          isPromotionalPricing: provider.isPromotionalPricing ? 'true' : 'false',
        },
        description: `Account Activation - ${companyName}`,
      });

      // Update provider with Stripe customer ID
      await db.update(providers)
        .set({
          stripeCustomerId: customerId,
        })
        .where(eq(providers.id, providerId));

      res.json({
        clientSecret: paymentIntent.client_secret,
        customerId
      });
    } catch (error) {
      console.error("Error creating activation payment:", error);
      res.status(500).json({ error: "Failed to create activation payment" });
    }
  });

  // Update provider status to active after successful payment (webhook or direct call)
  app.post("/api/activate-provider", async (req, res) => {
    try {
      const { providerId } = req.body;

      if (!providerId) {
        return res.status(400).json({ error: "Provider ID is required" });
      }

      await db.update(providers)
        .set({
          status: 'active',
          subscriptionStatus: 'active',
          subscriptionStartDate: new Date()
        })
        .where(eq(providers.id, providerId));

      res.json({ success: true, message: "Provider activated successfully" });
    } catch (error) {
      console.error("Error activating provider:", error);
      res.status(500).json({ error: "Failed to activate provider" });
    }
  });

  // Admin endpoint to get all providers with statistics
  app.get("/api/admin/providers", async (req, res) => {
    try {
      const allProviders = await db
        .select({
          id: providers.id,
          companyName: providers.companyName,
          contactName: providers.contactName,
          email: providers.email,
          phone: providers.phone,
          addressStreet: providers.addressStreet,
          addressCity: providers.addressCity,
          addressZip: providers.addressZip,
          status: providers.status,
          subscriptionStatus: providers.subscriptionStatus,
          createdAt: providers.createdAt,
        })
        .from(providers)
        .orderBy(providers.createdAt);

      // Get service and zip code counts for each provider
      const providersWithCounts = await Promise.all(
        allProviders.map(async (provider) => {
          const serviceCount = await db
            .select({ count: sql<number>`count(*)` })
            .from(providerServices)
            .where(eq(providerServices.providerId, provider.id));

          const zipCodeCount = await db
            .select({ count: sql<number>`count(distinct ${serviceCoverage.zipCode})` })
            .from(serviceCoverage)
            .innerJoin(providerServices, eq(serviceCoverage.providerServiceId, providerServices.id))
            .where(eq(providerServices.providerId, provider.id));

          return {
            ...provider,
            serviceCount: Number(serviceCount[0]?.count || 0),
            zipCodeCount: Number(zipCodeCount[0]?.count || 0),
          };
        })
      );

      res.json(providersWithCounts);
    } catch (error) {
      console.error("Error fetching admin providers:", error);
      res.status(500).json({ error: "Failed to fetch providers" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
