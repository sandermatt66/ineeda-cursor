import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Loader2 } from 'lucide-react';

const stripePublicKey = import.meta.env.VITE_STRIPE_PUBLIC_KEY;
const stripePromise = stripePublicKey ? loadStripe(stripePublicKey) : null;

interface PaymentFormProps {
  clientSecret: string;
  onSuccess: () => void;
  amount: number;
  isPromotionalPricing: boolean;
  returnUrl?: string;
  billingDetails?: {
    name: string;
    address: {
      line1: string;
      city: string;
      postal_code: string;
      country: string;
    };
  };
}

function PaymentForm({ clientSecret, onSuccess, amount, isPromotionalPricing, returnUrl, billingDetails }: PaymentFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const { toast } = useToast();
  const [isProcessing, setIsProcessing] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!stripe || !elements) {
      return;
    }

    setIsProcessing(true);

    try {
      const { error } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: returnUrl || `${window.location.origin}/registration-success`,
        },
      });

      if (error) {
        toast({
          title: "Payment Failed",
          description: error.message || "An error occurred while processing your payment.",
          variant: "destructive",
        });
        setIsProcessing(false);
      } else {
        // Payment succeeded, user will be redirected
        onSuccess();
      }
    } catch (err) {
      console.error("Payment error:", err);
      toast({
        title: "Payment Failed",
        description: "An unexpected error occurred. Please try again.",
        variant: "destructive",
      });
      setIsProcessing(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Payment Information</CardTitle>
          <CardDescription>
            {isPromotionalPricing ? (
              <>
                <div className="font-semibold text-foreground">1-Year Commitment - Promotional Pricing</div>
                <div className="text-sm mt-1">Annual charge: ${amount.toFixed(2)} (6 months of service)</div>
                <div className="text-sm text-muted-foreground mt-1">
                  Q1 & Q3 free, Q2 & Q4 paid at 50% discount
                </div>
              </>
            ) : (
              <>
                <div className="font-semibold text-foreground">Monthly Subscription</div>
                <div className="text-sm mt-1">Monthly charge: ${amount.toFixed(2)}</div>
              </>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <PaymentElement 
            options={billingDetails ? {
              defaultValues: {
                billingDetails: {
                  name: billingDetails.name,
                  address: billingDetails.address,
                },
              },
            } : undefined}
          />
          <div className="pt-2">
            <Button 
              type="submit" 
              className="w-full" 
              disabled={!stripe || isProcessing}
              data-testid="button-submit-payment"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Processing Payment...
                </>
              ) : (
                `Pay $${amount.toFixed(2)}`
              )}
            </Button>
          </div>
          <p className="text-xs text-center text-muted-foreground">
            Your payment is secure and encrypted. You can cancel anytime.
          </p>
        </CardContent>
      </Card>
    </form>
  );
}

interface EmbeddedPaymentFormProps {
  clientSecret: string;
  onSuccess: () => void;
  amount: number;
  isPromotionalPricing: boolean;
  returnUrl?: string;
  billingDetails?: {
    name: string;
    address: {
      line1: string;
      city: string;
      postal_code: string;
      country: string;
    };
  };
}

export default function EmbeddedPaymentForm({ 
  clientSecret, 
  onSuccess, 
  amount, 
  isPromotionalPricing,
  returnUrl,
  billingDetails
}: EmbeddedPaymentFormProps) {
  const options = {
    clientSecret,
    appearance: {
      theme: 'stripe' as const,
    },
  };

  if (!stripePromise) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Payment unavailable</CardTitle>
          <CardDescription>
            Set VITE_STRIPE_PUBLIC_KEY to collect the subscription payment.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Elements stripe={stripePromise} options={options}>
      <PaymentForm 
        clientSecret={clientSecret} 
        onSuccess={onSuccess} 
        amount={amount}
        isPromotionalPricing={isPromotionalPricing}
        returnUrl={returnUrl}
        billingDetails={billingDetails}
      />
    </Elements>
  );
}
