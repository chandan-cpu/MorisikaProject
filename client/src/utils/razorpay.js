import api from "../axios";

const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js";
const POLL_ATTEMPTS = 5;
const POLL_INTERVAL_MS = 2000;

// Amounts from the server are integer paise; display only.
export const paiseToRupees = (paise) =>
  `₹${(Number(paise || 0) / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

// Customer-facing label for Order.paymentStatus (backend value "success" is shown as "Paid")
export const PAYMENT_STATUS_LABELS = {
  pending: "Pending",
  success: "Paid",
  failed: "Failed",
  refunded: "Refunded",
  partially_refunded: "Partially refunded",
};

export const PAYMENT_STATUS_STYLES = {
  pending: "bg-yellow-100 text-yellow-800",
  success: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
  refunded: "bg-gray-200 text-gray-800",
  partially_refunded: "bg-orange-100 text-orange-800",
};

export const fmtDateTime = (d) =>
  d
    ? new Date(d).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      })
    : "";

export const isPaymentExpired = (order) =>
  Boolean(order?.paymentExpiresAt) &&
  new Date(order.paymentExpiresAt).getTime() < Date.now();

// An unpaid Razorpay order that can still be paid
export const canPayNow = (order) =>
  order?.paymentMethod === "razorpay" &&
  order.status === "pending" &&
  order.paymentStatus === "pending" &&
  !isPaymentExpired(order);

let scriptPromise = null;
const loadRazorpayScript = () => {
  if (window.Razorpay) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = CHECKOUT_SRC;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null; // allow a retry
        script.remove();
        reject(new Error("Failed to load Razorpay checkout"));
      };
      document.body.appendChild(script);
    });
  }
  return scriptPromise;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Poll the server briefly (the webhook may settle the payment). Returns the last status body or null.
export const pollPaymentStatus = async (orderId) => {
  let last = null;
  for (let i = 0; i < POLL_ATTEMPTS; i += 1) {
    try {
      const { data } = await api.get(`/payment/status/${orderId}`);
      last = data;
      if (data.paymentStatus === "success" || data.status === "cancelled") return data;
    } catch {
      // keep trying
    }
    if (i < POLL_ATTEMPTS - 1) await sleep(POLL_INTERVAL_MS);
  }
  return last;
};

const errText = (err, fallback) =>
  err?.response?.data?.msg || err?.response?.data?.error || fallback;

/**
 * Run the Razorpay payment for an existing pending order. The amount, key id and Razorpay order id
 * all come from the server; nothing amount-related is sent from here.
 *
 * Resolves (never rejects) with { outcome, msg } where outcome is one of
 *  paid | dismissed | pending | late_refund | expired | not_payable | error
 *
 * opts.prefill: { name, contact }   opts.onPaymentFailed(): called when an attempt fails inside the modal
 */
export const startRazorpayPayment = async (orderId, opts = {}) => {
  let session;
  try {
    const { data } = await api.post("/payment/create-order", { orderId });
    session = data;
  } catch (err) {
    const status = err?.response?.status;
    if (status === 409) {
      // Maybe it was already settled (e.g. by webhook)
      const result = await pollPaymentStatus(orderId);
      if (result?.paymentStatus === "success") return { outcome: "paid" };
      return { outcome: "not_payable", msg: errText(err, "This order can no longer be paid.") };
    }
    if (status === 410) {
      return { outcome: "expired", msg: errText(err, "The payment window for this order has expired.") };
    }
    return { outcome: "error", msg: errText(err, "Could not start payment. Please try again.") };
  }

  try {
    await loadRazorpayScript();
  } catch {
    return { outcome: "error", msg: "Could not load the payment gateway. Check your connection and try again." };
  }

  return new Promise((resolve) => {
    let submitted = false; // a successful payment was handed to us; ignore a later dismiss

    const finalize = async (response) => {
      submitted = true;
      try {
        await api.post("/payment/verify", {
          razorpay_order_id: response.razorpay_order_id,
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_signature: response.razorpay_signature,
        });
        resolve({ outcome: "paid" });
        return;
      } catch (err) {
        const body = err?.response?.data;
        if (err?.response?.status === 409 && String(body?.status || "").startsWith("late_")) {
          resolve({ outcome: "late_refund", msg: body.msg });
          return;
        }
      }
      // Verify failed or was uncertain: the webhook may still settle it
      const result = await pollPaymentStatus(orderId);
      if (result?.paymentStatus === "success") {
        resolve({ outcome: "paid" });
      } else {
        resolve({
          outcome: "pending",
          msg: "We could not confirm your payment yet. If money was deducted, your order will update automatically. Please check your order status.",
        });
      }
    };

    const options = {
      key: session.keyId,
      amount: session.amount, // paise, from the server
      currency: session.currency,
      order_id: session.razorpayOrderId,
      name: "Moriskia",
      description: `Order ${session.orderId}`,
      prefill: opts.prefill || {},
      handler: finalize,
      modal: {
        ondismiss: () => {
          if (!submitted) resolve({ outcome: "dismissed" });
        },
      },
    };

    try {
      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", () => {
        // Order stays pending; the customer can retry inside the modal or later
        if (opts.onPaymentFailed) opts.onPaymentFailed();
      });
      rzp.open();
    } catch {
      resolve({ outcome: "error", msg: "Could not open the payment window. Please try again." });
    }
  });
};
