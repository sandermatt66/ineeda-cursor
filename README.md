# I Need A

Marketplace app for homeowners and local service providers. This repository is the working copy of the ineeda.app application, including a faster provider service-area selection step.

## Provider signup

Registration is still three steps: company information, services, then coverage and payment.

On the coverage step, nearby ZIP codes load from the business ZIP. A provider can:

- Tap ZIP codes in the list
- Use Closest 3, Closest 6, or Closest 12
- Search by ZIP or city
- Change the radius to 5, 10, 15, or 25 miles
- Open the map when a boundary view is useful

Selections update the signup summary immediately. Coverage still requires 3 to 12 ZIP codes, and a ZIP is unavailable when any selected service already has 3 active providers there. Pricing remains services × ZIP codes × $10 per month.

## Run locally

```bash
npm install
npm run dev
```

The server listens on `PORT`, or port 5000 when `PORT` is unset.

A full deployment needs:

- `DATABASE_URL` for Neon Postgres
- `STRIPE_SECRET_KEY` for subscription payment
- `VITE_STRIPE_PUBLIC_KEY` for the payment form

When `DATABASE_URL` is unset, the app starts in local preview mode. Service lists, ZIP validation, and nearby ZIP lookup use bundled sample data so the signup flow can be reviewed. In that mode, registration and payment still need the real database and Stripe keys. Sample capacity treats `30313` as full and every other ZIP as open. The signup page still loads when `VITE_STRIPE_PUBLIC_KEY` is unset; the payment form asks for that key if registration reaches payment.

## Scripts

- `npm run dev` starts the Express server and Vite client
- `npm run check` typechecks the project
- `npm run build` builds the client and server
- `npm start` runs the production build
