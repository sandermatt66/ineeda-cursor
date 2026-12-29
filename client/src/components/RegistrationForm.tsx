import { lazy, Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { CheckCircle2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { Service } from "@shared/schema";
import { ServiceAreaPicker } from "./ServiceAreaPicker";

const EmbeddedPaymentForm = lazy(() => import("./EmbeddedPaymentForm"));

interface ServiceZipCodes {
  serviceId: number;
  serviceName: string;
  zipCodes: string[];
}

export function RegistrationForm() {
  const [step, setStep] = useState(1);
  const [companyName, setCompanyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [addressStreet, setAddressStreet] = useState("");
  const [addressCity, setAddressCity] = useState("");
  const [addressZip, setAddressZip] = useState("");
  const [selectedServiceIds, setSelectedServiceIds] = useState<number[]>([]);
  const [selectedZipCodes, setSelectedZipCodes] = useState<string[]>([]);
  const [usePromotionalPricing, setUsePromotionalPricing] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [providerId, setProviderId] = useState<number | null>(null);
  const [coverageBlocked, setCoverageBlocked] = useState(false);
  
  const { toast } = useToast();

  const { data: services = [] } = useQuery<Service[]>({
    queryKey: ['/api/services'],
  });

  // Validate zip code exists in database
  const { data: zipValidation, isLoading: isValidatingZip } = useQuery<{
    valid: boolean;
    city?: string;
    state?: string;
    error?: string;
  }>({
    queryKey: [`/api/validate-zip?zip=${addressZip}`],
    enabled: addressZip.length === 5,
    retry: false,
  });

  // Mutation to register provider and get provider ID
  const registerMutation = useMutation({
    mutationFn: async () => {
      // Convert to old format for backend compatibility
      const serviceZipCodes: ServiceZipCodes[] = selectedServiceIds.map(serviceId => {
        const service = services.find(s => s.id === serviceId);
        return {
          serviceId,
          serviceName: service?.name || "",
          zipCodes: selectedZipCodes
        };
      });

      const response = await apiRequest("POST", "/api/register", {
        companyName,
        contactName,
        email,
        phone,
        addressStreet,
        addressCity,
        addressZip,
        serviceZipCodes,
        isPromotionalPricing: usePromotionalPricing
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Registration failed");
      }
      return data;
    }
  });

  // Mutation to create Stripe subscription with embedded payment
  const subscriptionMutation = useMutation({
    mutationFn: async (providerId: number) => {
      const response = await apiRequest("POST", "/api/create-subscription", {
        providerId,
        amount: usePromotionalPricing ? promotionalAnnualCost : monthlyCost,
        isPromotionalPricing: usePromotionalPricing,
        email,
        companyName
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to create subscription");
      }
      return data;
    }
  });

  const toggleService = (serviceId: number) => {
    setSelectedServiceIds(prev => {
      if (prev.includes(serviceId)) {
        return prev.filter(id => id !== serviceId);
      } else {
        return [...prev, serviceId];
      }
    });
  };

  // Calculate pricing based on total zip codes and services
  const monthlyCost = selectedServiceIds.length * selectedZipCodes.length * 10;

  // Promotional pricing: 6 months free over 1 year (Q1 free, Q2 paid, Q3 free, Q4 paid)
  const promotionalAnnualCost = monthlyCost * 6; // Only pay for 6 months
  const regularAnnualCost = monthlyCost * 12;
  const annualSavings = regularAnnualCost - promotionalAnnualCost;

  // Check if zip is valid
  const isZipValid = zipValidation && zipValidation.valid === true;
  const canProceedToStep2 = companyName && contactName && email && phone && addressStreet && addressCity && addressZip.length === 5 && isZipValid && !isValidatingZip;
  const canProceedToStep3 = selectedServiceIds.length > 0;

  const handleCompleteRegistration = async () => {
    setIsSubmitting(true);
    try {
      // Step 1: Register the provider
      console.log("Starting registration...");
      const registerData = await registerMutation.mutateAsync();
      console.log("Registration response:", registerData);
      
      if (!registerData.success || !registerData.providerId) {
        throw new Error(registerData.message || "Registration failed");
      }

      // Check if in beta mode (no payment required)
      if (registerData.isBetaMode) {
        toast({
          title: "Registration Complete!",
          description: registerData.message || "You'll receive payment instructions when we launch.",
        });
        setIsSubmitting(false);
        // Redirect to success page after 2 seconds
        setTimeout(() => {
          window.location.href = "/registration-success?beta=true";
        }, 2000);
        return;
      }

      // Step 2: Create Stripe subscription and get client secret for embedded payment
      console.log("Creating subscription for provider:", registerData.providerId);
      const subscriptionData = await subscriptionMutation.mutateAsync(registerData.providerId);
      console.log("Subscription response:", subscriptionData);
      
      if (!subscriptionData.clientSecret) {
        console.error("No client secret in subscription data:", subscriptionData);
        throw new Error("Failed to create payment session");
      }

      // Step 3: Show embedded payment form
      setProviderId(registerData.providerId);
      setClientSecret(subscriptionData.clientSecret);
      setIsSubmitting(false);
      
      toast({
        title: "Registration Successful",
        description: "Please complete your payment below to activate your subscription.",
      });
    } catch (error) {
      console.error("Registration error:", error);
      toast({
        title: "Registration Failed",
        description: error instanceof Error ? error.message : "Please try again or contact support.",
        variant: "destructive",
      });
      setIsSubmitting(false);
    }
  };

  const handlePaymentSuccess = () => {
    // Payment successful - will be redirected by Stripe
    toast({
      title: "Payment Processing",
      description: "Your payment is being processed. You'll be redirected shortly.",
    });
  };

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-8">
        <div className="flex items-center justify-between mb-4">
          {[1, 2, 3].map((s) => (
            <div key={s} className="flex items-center">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold ${
                  step >= s ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                }`}
              >
                {s}
              </div>
              {s < 3 && (
                <div className={`w-24 h-1 ${step > s ? "bg-primary" : "bg-muted"}`} />
              )}
            </div>
          ))}
        </div>
        <div className="flex justify-between text-sm text-muted-foreground">
          <span>Company Info</span>
          <span>Services</span>
          <span>Coverage & Payment</span>
        </div>
      </div>

      {step === 1 && (
        <Card>
          <CardHeader>
            <CardTitle>Company Information</CardTitle>
            <CardDescription>Tell us about your business</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="company">Company Name</Label>
                <Input
                  id="company"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="ABC Services LLC"
                  data-testid="input-company-name"
                />
              </div>
              <div>
                <Label htmlFor="contact">Contact Name</Label>
                <Input
                  id="contact"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="John Smith"
                  data-testid="input-contact-name"
                />
              </div>
              <div>
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="contact@example.com"
                  data-testid="input-email"
                />
              </div>
              <div>
                <Label htmlFor="phone">Phone</Label>
                <Input
                  id="phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="(555) 123-4567"
                  data-testid="input-phone"
                />
              </div>
            </div>

            <div className="space-y-4 border-t pt-4 mt-4">
              <h3 className="font-semibold text-lg">Primary Business Address</h3>
              <p className="text-sm text-muted-foreground">PO Boxes are not allowed</p>
              
              <div>
                <Label htmlFor="addressStreet">Street Address</Label>
                <Input
                  id="addressStreet"
                  type="text"
                  value={addressStreet}
                  onChange={(e) => {
                    const value = e.target.value;
                    // Check for PO Box patterns
                    const poBoxPattern = /\b(p\.?\s*o\.?|post\s+office)\s*(box|bin)?\b/i;
                    if (poBoxPattern.test(value)) {
                      toast({
                        title: "PO Box Not Allowed",
                        description: "Please enter a physical street address",
                        variant: "destructive"
                      });
                      return;
                    }
                    setAddressStreet(value);
                  }}
                  placeholder="123 Main Street"
                  data-testid="input-address-street"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="addressCity">City</Label>
                  <Input
                    id="addressCity"
                    type="text"
                    value={addressCity}
                    onChange={(e) => setAddressCity(e.target.value)}
                    placeholder="New York"
                    data-testid="input-address-city"
                  />
                </div>
                <div>
                  <Label htmlFor="addressZip">Zip Code</Label>
                  <Input
                    id="addressZip"
                    type="text"
                    value={addressZip}
                    onChange={(e) => {
                      const value = e.target.value.replace(/\D/g, '').slice(0, 5);
                      setAddressZip(value);
                    }}
                    placeholder="10001"
                    maxLength={5}
                    data-testid="input-address-zip"
                    className={addressZip.length === 5 && zipValidation && !zipValidation.valid ? "border-destructive" : ""}
                  />
                  {addressZip.length === 5 && isValidatingZip && (
                    <p className="text-sm text-muted-foreground mt-1">Validating zip code...</p>
                  )}
                  {addressZip.length === 5 && zipValidation && !zipValidation.valid && (
                    <p className="text-sm text-destructive mt-1">{zipValidation.error || "Invalid zip code"}</p>
                  )}
                  {addressZip.length === 5 && zipValidation && zipValidation.valid && (
                    <p className="text-sm text-green-600 mt-1">✓ {zipValidation.city}, {zipValidation.state}</p>
                  )}
                </div>
              </div>
            </div>

            <Button 
              onClick={() => setStep(2)} 
              className="w-full" 
              disabled={!canProceedToStep2}
              data-testid="button-next-step"
            >
              Continue to Services
            </Button>
          </CardContent>
        </Card>
      )}

      {step === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>Service Selection</CardTitle>
            <CardDescription>
              Select all services you provide. You'll choose your coverage area in the next step.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div>
              <Label className="text-base">Services Offered</Label>
              <p className="text-sm text-muted-foreground mb-3">
                Select all services you provide
              </p>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {services.map((service) => (
                  <div key={service.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`service-${service.id}`}
                      checked={selectedServiceIds.includes(service.id)}
                      onCheckedChange={() => toggleService(service.id)}
                      data-testid={`checkbox-${service.value}`}
                    />
                    <Label htmlFor={`service-${service.id}`} className="cursor-pointer text-sm">
                      {service.name}
                    </Label>
                  </div>
                ))}
              </div>
            </div>

            {selectedServiceIds.length > 0 && (
              <Alert>
                <CheckCircle2 className="h-4 w-4" />
                <AlertDescription>
                  {selectedServiceIds.length} service{selectedServiceIds.length > 1 ? 's' : ''} selected. 
                  You'll select 3-12 zip codes for coverage in the next step.
                </AlertDescription>
              </Alert>
            )}

            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setStep(1)} className="w-full">
                Back
              </Button>
              <Button
                onClick={() => setStep(3)}
                disabled={!canProceedToStep3}
                className="w-full"
                data-testid="button-next-step"
              >
                Select Service Areas
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 3 && !clientSecret && (
        <Card>
          <CardContent className="space-y-6 pt-6">
            <div className="space-y-4">
              <div className="border-2 border-border rounded-lg p-4 sm:p-6">
                <ServiceAreaPicker
                  centerZip={addressZip}
                  serviceIds={selectedServiceIds}
                  selectedZipCodes={selectedZipCodes}
                  onZipCodesChange={setSelectedZipCodes}
                  onBlockedChange={setCoverageBlocked}
                />
              </div>

              {selectedZipCodes.length >= 3 && selectedZipCodes.length <= 12 && (
                <div className="pt-4 border-t">
                  <div className="flex justify-between items-center mb-2">
                    <span className="font-semibold">Total Monthly Cost:</span>
                    <span className="text-2xl font-bold text-primary">${monthlyCost}/month</span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {selectedServiceIds.length} service{selectedServiceIds.length > 1 ? 's' : ''} × {selectedZipCodes.length} zip code{selectedZipCodes.length > 1 ? 's' : ''} × $10 = ${monthlyCost}/month
                  </p>
                </div>
              )}
            </div>

            {selectedZipCodes.length >= 3 && selectedZipCodes.length <= 12 && (
              <>
                <div className="space-y-4 border-t pt-4">
                  <div 
                    className={`border-2 rounded-lg p-4 cursor-pointer transition-colors ${
                      usePromotionalPricing ? 'border-primary bg-primary/5' : 'border-border'
                    }`}
                    onClick={() => setUsePromotionalPricing(true)}
                  >
                    <div className="flex items-start gap-3">
                      <Checkbox 
                        checked={usePromotionalPricing}
                        onCheckedChange={(checked) => setUsePromotionalPricing(!!checked)}
                        data-testid="checkbox-promotional-pricing"
                      />
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="font-semibold">1 Year Commitment - 6 Months Free!</h3>
                          <Badge variant="default">RECOMMENDED</Badge>
                        </div>
                        <p className="text-sm text-muted-foreground mb-2">
                          Pay for only 6 months when you commit to 1 year. Free months: Q1 & Q3.
                        </p>
                        <div className="space-y-1">
                          <div className="flex justify-between text-sm">
                            <span>Annual Total:</span>
                            <span className="font-semibold">${promotionalAnnualCost}</span>
                          </div>
                          <div className="flex justify-between text-sm text-green-600">
                            <span>You Save:</span>
                            <span className="font-semibold">${annualSavings}</span>
                          </div>
                          <div className="flex justify-between text-xs text-muted-foreground">
                            <span>Effective monthly rate:</span>
                            <span>${(promotionalAnnualCost / 12).toFixed(2)}/month</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div 
                    className={`border-2 rounded-lg p-4 cursor-pointer transition-colors ${
                      !usePromotionalPricing ? 'border-primary bg-primary/5' : 'border-border'
                    }`}
                    onClick={() => setUsePromotionalPricing(false)}
                  >
                    <div className="flex items-start gap-3">
                      <Checkbox 
                        checked={!usePromotionalPricing}
                        onCheckedChange={(checked) => setUsePromotionalPricing(!checked)}
                        data-testid="checkbox-monthly-pricing"
                      />
                      <div className="flex-1">
                        <h3 className="font-semibold mb-1">Monthly Subscription</h3>
                        <p className="text-sm text-muted-foreground mb-2">
                          Pay month-to-month. Cancel anytime.
                        </p>
                        <div className="text-sm">
                          <span className="font-semibold">${monthlyCost}/month</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bg-muted p-6 rounded-md">
                  <h4 className="font-semibold mb-3">Registration Summary</h4>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Company:</span>
                      <span className="font-medium">{companyName}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Services:</span>
                      <span className="font-medium">{selectedServiceIds.length}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Total Zip Codes:</span>
                      <span className="font-medium">{selectedZipCodes.length}</span>
                    </div>
                    <div className="flex justify-between pt-2 border-t">
                      <span className="text-muted-foreground">Plan:</span>
                      <span className="font-medium">
                        {usePromotionalPricing ? '1 Year (50% off)' : 'Monthly'}
                      </span>
                    </div>
                    <div className="flex justify-between text-lg font-semibold pt-2 border-t">
                      <span>Amount Due:</span>
                      <span className="text-primary">
                        ${usePromotionalPricing ? promotionalAnnualCost : monthlyCost}
                        {usePromotionalPricing ? '/year' : '/month'}
                      </span>
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setStep(2)} className="w-full" disabled={isSubmitting} data-testid="button-back-to-step-2">
                Back
              </Button>
              <Button 
                className="w-full" 
                data-testid="button-complete-registration"
                onClick={handleCompleteRegistration}
                disabled={isSubmitting || coverageBlocked || selectedZipCodes.length < 3 || selectedZipCodes.length > 12}
              >
                {isSubmitting ? "Processing..." : "Complete Registration & Pay"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === 3 && clientSecret && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Registration Summary</CardTitle>
              <CardDescription>Review your registration details</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Company:</span>
                  <span className="font-medium">{companyName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Contact:</span>
                  <span className="font-medium">{contactName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Email:</span>
                  <span className="font-medium">{email}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Services:</span>
                  <span className="font-medium">{selectedServiceIds.length}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total Zip Codes:</span>
                  <span className="font-medium">{selectedZipCodes.length}</span>
                </div>
                <div className="flex justify-between pt-2 border-t">
                  <span className="text-muted-foreground">Plan:</span>
                  <span className="font-medium">
                    {usePromotionalPricing ? '1 Year (50% off)' : 'Monthly'}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Suspense fallback={<p className="text-sm text-muted-foreground">Loading payment…</p>}>
            <EmbeddedPaymentForm
              clientSecret={clientSecret}
              onSuccess={handlePaymentSuccess}
              amount={usePromotionalPricing ? promotionalAnnualCost : monthlyCost}
              isPromotionalPricing={usePromotionalPricing}
              billingDetails={{
                name: contactName,
                address: {
                  line1: addressStreet,
                  city: addressCity,
                  postal_code: addressZip,
                  country: 'US',
                },
              }}
            />
          </Suspense>
        </div>
      )}

    </div>
  );
}
