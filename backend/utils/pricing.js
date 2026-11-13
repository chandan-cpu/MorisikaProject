// Server-side pricing. All money math is done in integer paise from live DB prices.
// The client never supplies a price or an amount.

const SHIPPING_PAISE = 4000; // flat Rs 40 per order

// Rupees (may be fractional) -> integer paise
const toPaise = (rupees) => Math.round(Number(rupees) * 100);

// discountPrice only applies when it is set (> 0) and actually lower than price
const effectiveUnitPaise = (product) => {
    const price = toPaise(product.price);
    const discount = toPaise(product.discountPrice || 0);
    return discount > 0 && discount < price ? discount : price;
};

// cartItems: cart.items with `product` populated.
// Returns { ok: true, items, subtotalPaise, shippingPaise, amountPaise }
// or      { ok: false, status, msg }
const computeCartPricing = (cartItems) => {
    const items = [];
    let subtotalPaise = 0;

    for (const item of cartItems) {
        const product = item.product;
        if (!product || product.isActive === false) {
            return {
                ok: false,
                status: 409,
                msg: `"${product?.name || 'An item'}" is no longer available. Please remove it from your cart.`,
            };
        }
        const quantity = Number(item.quantity);
        if (!Number.isInteger(quantity) || quantity < 1) {
            return { ok: false, status: 400, msg: 'Invalid item quantity in cart' };
        }
        const unitPaise = effectiveUnitPaise(product);
        if (!Number.isFinite(unitPaise) || unitPaise <= 0) {
            return { ok: false, status: 409, msg: `"${product.name}" has an invalid price.` };
        }
        subtotalPaise += unitPaise * quantity;
        items.push({
            product: product._id,
            quantity,
            priceAtPurchase: unitPaise / 100,
        });
    }

    if (items.length === 0) return { ok: false, status: 400, msg: 'Cart is empty' };

    const shippingPaise = SHIPPING_PAISE;
    return { ok: true, items, subtotalPaise, shippingPaise, amountPaise: subtotalPaise + shippingPaise };
};

module.exports = { SHIPPING_PAISE, toPaise, effectiveUnitPaise, computeCartPricing };
