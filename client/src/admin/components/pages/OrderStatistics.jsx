import React, { useCallback, useEffect, useState } from 'react';
import {
    ShoppingBag, Clock, CheckCircle, XCircle, IndianRupee, Package, Truck,
    Users, AlertTriangle, ShieldCheck, Search, X, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../../axios';

const statusColors = {
    pending: 'bg-yellow-100 text-yellow-800 border-yellow-200',
    paid: 'bg-blue-100 text-blue-800 border-blue-200',
    shipped: 'bg-purple-100 text-purple-800 border-purple-200',
    delivered: 'bg-green-100 text-green-800 border-green-200',
    cancelled: 'bg-red-100 text-red-800 border-red-200',
};
const paymentColors = {
    pending: 'text-yellow-700 bg-yellow-50',
    success: 'text-green-700 bg-green-50',
    failed: 'text-red-700 bg-red-50',
    refunded: 'text-gray-700 bg-gray-100',
    partially_refunded: 'text-orange-700 bg-orange-50',
};
// Readable text for the error `code` values returned by the refund route
const REFUND_ERRORS = {
    not_razorpay: 'Only Razorpay orders can be refunded here.',
    payment_not_found: 'No payment record exists for this order.',
    invalid_amount: 'Enter a valid refund amount.',
    not_refundable: 'This payment is not in a refundable state.',
    exceeds_refundable: 'The amount is more than the refundable balance.',
    razorpay_rejected: 'Razorpay rejected the refund.',
    razorpay_unavailable: 'Razorpay could not be reached. The refund is marked pending and will be reconciled automatically, do not retry yet.',
};
const paise = (p) => `₹${(Number(p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Rupees text -> integer paise, or null if not a valid positive amount with at most 2 decimals
const rupeesToPaise = (text) => {
    const t = String(text).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
    const [whole, frac = ''] = t.split('.');
    const value = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
    return value > 0 ? value : null;
};
// Mirrors the backend's allowed transitions
const NEXT_STATUS = {
    pending: ['paid', 'shipped', 'cancelled'],
    paid: ['shipped', 'cancelled'],
    shipped: ['delivered', 'cancelled'],
    delivered: [],
    cancelled: [],
};

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDate = (d) =>
    d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
const errMsg = (e, fallback) => e?.response?.data?.msg || fallback;

const Badge = ({ value, map }) => (
    <span className={`px-2.5 py-1 text-xs font-medium rounded-full border capitalize ${map[value] || ''}`}>{value}</span>
);

const StatCard = ({ icon: Icon, label, value, sub, color }) => (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
        <div className={`inline-flex p-2.5 rounded-lg ${color}`}>
            <Icon className="w-5 h-5 text-white" />
        </div>
        <p className="text-2xl font-bold text-gray-800 mt-3">{value}</p>
        <p className="text-sm text-gray-500">{label}</p>
        {sub && <p className="text-xs text-gray-400 mt-0.5">{sub}</p>}
    </div>
);

const RevenueChart = ({ data }) => {
    const max = Math.max(...data.map((d) => d.revenue), 1);
    return (
        <div className="flex items-end gap-1 h-44">
            {data.map((d) => (
                <div key={d.label} className="flex-1 flex flex-col justify-end h-full group relative min-w-[3px]">
                    <div
                        className="bg-blue-500 hover:bg-blue-600 rounded-t transition-colors"
                        style={{ height: `${(d.revenue / max) * 100}%`, minHeight: d.revenue ? 2 : 0 }}
                    />
                    <div className="hidden group-hover:block absolute bottom-full mb-1 left-1/2 -translate-x-1/2 bg-gray-900 text-white text-xs rounded px-2 py-1 whitespace-nowrap z-10">
                        {d.label}: {money(d.revenue)} ({d.orders})
                    </div>
                </div>
            ))}
        </div>
    );
};

const OrderModal = ({ orderId, onClose, onChanged }) => {
    const [order, setOrder] = useState(null);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState('');
    const [courier, setCourier] = useState('');
    const [tracking, setTracking] = useState('');
    const [adminNotes, setAdminNotes] = useState('');
    const [payInfo, setPayInfo] = useState(null);
    const [refundAmount, setRefundAmount] = useState('');
    const [refundReason, setRefundReason] = useState('');

    const load = useCallback(async () => {
        try {
            const { data } = await api.get(`/admin/orders/${orderId}`);
            setOrder(data.order);
            setPayInfo(data.payment || null);
            setCourier(data.order.courier || '');
            setTracking(data.order.trackingNumber || '');
            setAdminNotes(data.order.adminNotes || '');
        } catch (e) {
            toast.error(errMsg(e, 'Failed to load order'));
            onClose();
        }
    }, [orderId, onClose]);

    useEffect(() => { load(); }, [load]);

    const run = async (fn, success) => {
        setBusy(true);
        try {
            await fn();
            toast.success(success);
            await load();
            onChanged();
        } catch (e) {
            toast.error(errMsg(e, 'Action failed'));
        } finally {
            setBusy(false);
        }
    };

    const setStatus = (status) => {
        if (status === 'cancelled' && !window.confirm('Cancel this order?')) return;
        run(() => api.patch(`/admin/orders/${orderId}/status`, { status, note, courier, trackingNumber: tracking }), `Order marked ${status}`);
    };
    const payment = (action) =>
        run(() => api.patch(`/admin/orders/${orderId}/payment`, { action, note }), action === 'approve' ? 'Payment verified' : 'Payment rejected');
    const refund = async () => {
        let amountPaise; // omitted = full remaining balance
        if (refundAmount.trim() !== '') {
            amountPaise = rupeesToPaise(refundAmount);
            if (amountPaise === null) return toast.error('Enter the refund amount in rupees, e.g. 150 or 150.50');
            if (amountPaise > payInfo.refundablePaise) return toast.error(`Maximum refundable is ${paise(payInfo.refundablePaise)}`);
        }
        const label = amountPaise === undefined ? `the full remaining ${paise(payInfo.refundablePaise)}` : paise(amountPaise);
        if (!window.confirm(`Refund ${label} to the customer? This cannot be undone.`)) return;

        setBusy(true);
        try {
            const body = { reason: refundReason };
            if (amountPaise !== undefined) body.amountPaise = amountPaise;
            await api.post(`/admin/orders/${orderId}/refund`, body);
            toast.success('Refund initiated');
            setRefundAmount('');
            setRefundReason('');
            await load();
            onChanged();
        } catch (e) {
            const d = e?.response?.data;
            let text = REFUND_ERRORS[d?.code] || d?.msg || 'Refund failed';
            if (d?.code === 'exceeds_refundable' && d.refundablePaise != null) text += ` Refundable: ${paise(d.refundablePaise)}.`;
            if (d?.code === 'razorpay_rejected' && d.msg) text += ` (${d.msg})`;
            toast.error(text, { autoClose: 8000 });
            await load(); // balances may have changed
        } finally {
            setBusy(false);
        }
    };
    const saveMeta = () =>
        run(() => api.patch(`/admin/orders/${orderId}/meta`, { adminNotes, courier, trackingNumber: tracking }), 'Details saved');

    const a = order?.shippingAddress;
    const closed = order && ['delivered', 'cancelled'].includes(order.status);

    return (
        <div className="fixed inset-0 bg-black/40 z-50 flex justify-end" onClick={onClose}>
            <div className="bg-white w-full max-w-lg h-full overflow-y-auto p-5 space-y-5" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between">
                    <h2 className="font-bold text-lg text-gray-800">Order details</h2>
                    <button onClick={onClose} className="p-1 hover:bg-gray-100 rounded"><X className="w-5 h-5" /></button>
                </div>

                {!order ? <p className="text-gray-500">Loading...</p> : (
                    <>
                        <div>
                            <p className="font-mono text-sm text-gray-700">{order.orderId}</p>
                            <div className="flex gap-2 mt-2 items-center flex-wrap">
                                <Badge value={order.status} map={statusColors} />
                                <Badge value={`payment ${order.paymentStatus}`} map={{ [`payment ${order.paymentStatus}`]: paymentColors[order.paymentStatus] }} />
                                <span className="text-xs text-gray-500 uppercase">{order.paymentMethod}</span>
                            </div>
                            <p className="text-xs text-gray-400 mt-1">Placed {fmtDate(order.createdAt)}</p>
                        </div>

                        <section>
                            <h3 className="text-sm font-semibold text-gray-700 mb-1">Customer</h3>
                            <p className="text-sm">{order.user?.name} · {order.user?.email}</p>
                            <p className="text-sm text-gray-600 mt-2">
                                {a.fullName}, {a.phone}<br />
                                {a.addressLine1}{a.addressLine2 ? `, ${a.addressLine2}` : ''}<br />
                                {a.city}, {a.state} - {a.pincode}, {a.country}
                            </p>
                        </section>

                        <section>
                            <h3 className="text-sm font-semibold text-gray-700 mb-1">Items</h3>
                            <ul className="divide-y text-sm">
                                {order.items.map((it, i) => (
                                    <li key={i} className="py-2 flex justify-between gap-3">
                                        <span>{it.product?.name || 'Deleted product'} × {it.quantity}</span>
                                        <span>{money(it.priceAtPurchase * it.quantity)}</span>
                                    </li>
                                ))}
                            </ul>
                            <p className="text-right font-bold mt-2">{money(order.totalAmount)}</p>
                        </section>

                        {order.paymentMethod === 'upi' && (
                            <section className="bg-gray-50 rounded-lg p-3 text-sm">
                                <h3 className="font-semibold text-gray-700 mb-1">UPI payment</h3>
                                <p>UPI ID: {order.upiId || '-'}</p>
                                <p>UTR: {order.utr || 'Not provided'}</p>
                                {order.paymentStatus !== 'success' && !closed && (
                                    <div className="flex gap-2 mt-3">
                                        <button disabled={busy} onClick={() => payment('approve')}
                                            className="px-3 py-1.5 bg-green-600 text-white rounded-lg text-sm disabled:opacity-50">
                                            Verify payment
                                        </button>
                                        {order.paymentStatus !== 'failed' && (
                                            <button disabled={busy} onClick={() => payment('reject')}
                                                className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-sm disabled:opacity-50">
                                                Reject
                                            </button>
                                        )}
                                    </div>
                                )}
                            </section>
                        )}

                        {order.paymentMethod === 'razorpay' && (
                            <section className="bg-gray-50 rounded-lg p-3 text-sm space-y-2">
                                <h3 className="font-semibold text-gray-700">Razorpay payment</h3>
                                {!payInfo ? (
                                    <p className="text-gray-500">No payment attempt has been started for this order.</p>
                                ) : (
                                    <>
                                        <div className="flex flex-wrap gap-2 items-center">
                                            <span className="px-2.5 py-1 text-xs font-medium rounded-full border bg-white capitalize">
                                                {payInfo.status.replace('_', ' ')}
                                            </span>
                                            {payInfo.needsAdminReview && (
                                                <span className="px-2.5 py-1 text-xs font-medium rounded-full bg-red-100 text-red-800 border border-red-200">
                                                    Needs admin review
                                                </span>
                                            )}
                                            {payInfo.lateCapture && (
                                                <span className="px-2.5 py-1 text-xs font-medium rounded-full bg-orange-100 text-orange-800 border border-orange-200">
                                                    Late capture
                                                </span>
                                            )}
                                        </div>
                                        <div className="grid grid-cols-3 gap-2 text-xs text-gray-600">
                                            <div><p className="text-gray-400">Amount</p><p className="text-sm font-medium text-gray-800">{paise(payInfo.amountPaise)}</p></div>
                                            <div><p className="text-gray-400">Refunded</p><p className="text-sm font-medium text-gray-800">{paise(payInfo.refundedPaise)}</p></div>
                                            <div><p className="text-gray-400">Refundable</p><p className="text-sm font-medium text-gray-800">{paise(payInfo.refundablePaise)}</p></div>
                                        </div>
                                        <p className="text-xs text-gray-500 break-all">
                                            Order {payInfo.razorpayOrderId}
                                            {payInfo.razorpayPaymentId ? ` · Payment ${payInfo.razorpayPaymentId}` : ''}
                                        </p>

                                        {payInfo.refunds?.length > 0 && (
                                            <div>
                                                <p className="font-medium text-gray-700 mb-1">Refunds</p>
                                                <ul className="divide-y text-xs">
                                                    {payInfo.refunds.map((r, i) => (
                                                        <li key={r._id || i} className="py-1.5 flex justify-between gap-2">
                                                            <span className="text-gray-600">
                                                                {fmtDate(r.createdAt)} · {r.source || 'admin'}
                                                                {r.reason ? ` · ${r.reason}` : ''}
                                                            </span>
                                                            <span className="whitespace-nowrap">
                                                                {paise(r.amountPaise)} <span className="capitalize text-gray-500">({r.status})</span>
                                                            </span>
                                                        </li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}

                                        {payInfo.refundablePaise > 0 && ['captured', 'partially_refunded'].includes(payInfo.status) && (
                                            <div className="space-y-2 pt-2 border-t">
                                                <p className="font-medium text-gray-700">Issue refund</p>
                                                <input value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)}
                                                    inputMode="decimal"
                                                    placeholder={`Amount in ₹ (blank = full ${paise(payInfo.refundablePaise)})`}
                                                    className="border rounded-lg px-3 py-2 text-sm w-full bg-white" />
                                                <input value={refundReason} onChange={(e) => setRefundReason(e.target.value)}
                                                    maxLength={200} placeholder="Reason (optional)"
                                                    className="border rounded-lg px-3 py-2 text-sm w-full bg-white" />
                                                <button disabled={busy} onClick={refund}
                                                    className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-sm disabled:opacity-50">
                                                    {busy ? 'Working...' : 'Refund'}
                                                </button>
                                            </div>
                                        )}
                                    </>
                                )}
                            </section>
                        )}

                        <section className="space-y-2">
                            <h3 className="text-sm font-semibold text-gray-700">Shipping</h3>
                            <div className="grid grid-cols-2 gap-2">
                                <input value={courier} onChange={(e) => setCourier(e.target.value)} placeholder="Courier"
                                    className="border rounded-lg px-3 py-2 text-sm" />
                                <input value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="Tracking number"
                                    className="border rounded-lg px-3 py-2 text-sm" />
                            </div>
                            <textarea value={adminNotes} onChange={(e) => setAdminNotes(e.target.value)} rows={2}
                                placeholder="Internal notes (not visible to customer)"
                                className="border rounded-lg px-3 py-2 text-sm w-full" />
                            <button disabled={busy} onClick={saveMeta}
                                className="px-3 py-1.5 border rounded-lg text-sm hover:bg-gray-50 disabled:opacity-50">
                                Save details
                            </button>
                        </section>

                        {!closed && (
                            <section className="space-y-2">
                                <h3 className="text-sm font-semibold text-gray-700">Update status</h3>
                                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note for history"
                                    className="border rounded-lg px-3 py-2 text-sm w-full" />
                                <div className="flex flex-wrap gap-2">
                                    {NEXT_STATUS[order.status].map((s) => (
                                        <button key={s} disabled={busy} onClick={() => setStatus(s)}
                                            className={`px-3 py-1.5 rounded-lg text-sm capitalize border disabled:opacity-50 ${statusColors[s]}`}>
                                            Mark {s}
                                        </button>
                                    ))}
                                </div>
                            </section>
                        )}

                        <section>
                            <h3 className="text-sm font-semibold text-gray-700 mb-1">History</h3>
                            {order.statusHistory?.length ? (
                                <ul className="text-sm space-y-1">
                                    {[...order.statusHistory].reverse().map((h, i) => (
                                        <li key={i} className="text-gray-600">
                                            <span className="capitalize font-medium">{h.status}</span> · {fmtDate(h.at)}
                                            {h.changedBy?.name ? ` · ${h.changedBy.name}` : ''}
                                            {h.note ? ` — ${h.note}` : ''}
                                        </li>
                                    ))}
                                </ul>
                            ) : <p className="text-sm text-gray-400">No changes yet</p>}
                        </section>
                    </>
                )}
            </div>
        </div>
    );
};

const OrderStatistics = () => {
    const [stats, setStats] = useState(null);
    const [range, setRange] = useState('month');
    const [orders, setOrders] = useState([]);
    const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
    const [filters, setFilters] = useState({ status: '', paymentStatus: '', from: '', to: '', search: '' });
    const [searchInput, setSearchInput] = useState('');
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [selected, setSelected] = useState(null);
    const [updatingId, setUpdatingId] = useState(null);

    const loadStats = useCallback(async () => {
        try {
            const { data } = await api.get('/admin/stats', { params: { range } });
            setStats(data);
        } catch (e) {
            toast.error(errMsg(e, 'Failed to load statistics'));
        }
    }, [range]);

    const loadOrders = useCallback(async () => {
        setLoading(true);
        try {
            const params = { page, limit: 10 };
            Object.entries(filters).forEach(([k, v]) => { if (v) params[k] = v; });
            const { data } = await api.get('/admin/orders', { params });
            setOrders(data.orders);
            setPagination({ page: data.page, pages: data.pages, total: data.total });
        } catch (e) {
            toast.error(errMsg(e, 'Failed to load orders'));
        } finally {
            setLoading(false);
        }
    }, [filters, page]);

    useEffect(() => { loadStats(); }, [loadStats]);
    useEffect(() => { loadOrders(); }, [loadOrders]);

    // Debounce the search box
    useEffect(() => {
        const t = setTimeout(() => {
            setFilters((f) => (f.search === searchInput ? f : { ...f, search: searchInput }));
            setPage(1);
        }, 400);
        return () => clearTimeout(t);
    }, [searchInput]);

    const setFilter = (key, value) => {
        setFilters((f) => ({ ...f, [key]: value }));
        setPage(1);
    };
    const refresh = () => { loadStats(); loadOrders(); };

    // Change status straight from the table dropdown
    const changeStatus = async (order, status) => {
        if (status === order.status) return;
        if (status === 'cancelled' && !window.confirm(`Cancel order ${order.orderId}? Stock will be returned.`)) return;
        setUpdatingId(order.orderId);
        try {
            await api.patch(`/admin/orders/${order.orderId}/status`, { status });
            toast.success(`Order marked ${status}`);
            refresh();
        } catch (e) {
            toast.error(errMsg(e, 'Failed to update status'));
        } finally {
            setUpdatingId(null);
        }
    };
    const closeModal = useCallback(() => setSelected(null), []);

    const s = stats;
    const by = s?.byStatus;
    const inputCls = 'px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500';

    return (
        <div className="w-full min-h-screen bg-gray-50 px-4 py-6 sm:px-6 lg:px-8">
            <div className="mb-6">
                <h1 className="text-xl sm:text-2xl font-bold text-gray-800">Dashboard & Orders</h1>
                <p className="text-gray-500 mt-1 text-sm">Live overview of your store</p>
            </div>

            {/* Stat cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
                <StatCard icon={ShoppingBag} color="bg-blue-500" label="Total orders" value={s ? s.totalOrders : '-'} />
                <StatCard icon={Clock} color="bg-yellow-500" label="Pending orders" value={by ? by.pending.count : '-'}
                    sub={by && `${money(by.pending.value)} value`} />
                <StatCard icon={Truck} color="bg-purple-500" label="Shipped" value={by ? by.shipped.count : '-'} />
                <StatCard icon={CheckCircle} color="bg-green-500" label="Delivered" value={by ? by.delivered.count : '-'} />
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <StatCard icon={IndianRupee} color="bg-indigo-500" label="Revenue (verified payments)" value={s ? money(s.revenue) : '-'}
                    sub={s && `Avg order ${money(s.avgOrderValue)}`} />
                <StatCard icon={ShieldCheck} color="bg-orange-500" label="Awaiting payment check" value={s ? s.awaitingVerification : '-'}
                    sub="UPI orders to verify" />
                <StatCard icon={AlertTriangle} color="bg-red-500" label="Low stock products" value={s ? s.lowStock : '-'}
                    sub="5 or fewer left" />
                <StatCard icon={Users} color="bg-teal-500" label="Customers" value={s ? s.customers : '-'} />
            </div>

            {/* Chart + top products */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
                <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-gray-200 p-5">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="font-semibold text-gray-800">Revenue</h3>
                        <select value={range} onChange={(e) => setRange(e.target.value)} className={inputCls}>
                            <option value="week">Last 7 days</option>
                            <option value="month">Last 30 days</option>
                            <option value="year">Last 12 months</option>
                        </select>
                    </div>
                    {s ? <RevenueChart data={s.chart} /> : <p className="text-gray-400 text-sm">Loading...</p>}
                </div>

                <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
                    <h3 className="font-semibold text-gray-800 mb-3">Top products</h3>
                    {s?.topProducts?.length ? (
                        <ul className="space-y-3">
                            {s.topProducts.map((p) => (
                                <li key={p._id} className="flex items-center justify-between text-sm gap-2">
                                    <span className="flex items-center gap-2 min-w-0">
                                        <Package className="w-4 h-4 text-gray-400 shrink-0" />
                                        <span className="truncate">{p.name || 'Deleted product'}</span>
                                    </span>
                                    <span className="text-gray-500 shrink-0">{p.sold} sold</span>
                                </li>
                            ))}
                        </ul>
                    ) : <p className="text-sm text-gray-400">No sales yet</p>}
                </div>
            </div>

            {/* Filters */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                    <div className="relative flex-1">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
                        <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                            placeholder="Search order ID, customer, phone, UTR"
                            className={`${inputCls} pl-9 w-full`} />
                    </div>
                    <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)} className={inputCls}>
                        <option value="">All status</option>
                        {Object.keys(statusColors).map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                    <select value={filters.paymentStatus} onChange={(e) => setFilter('paymentStatus', e.target.value)} className={inputCls}>
                        <option value="">All payments</option>
                        <option value="pending">Payment pending</option>
                        <option value="success">Payment success</option>
                        <option value="failed">Payment failed</option>
                        <option value="refunded">Payment refunded</option>
                        <option value="partially_refunded">Payment partially refunded</option>
                    </select>
                    <input type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} className={inputCls} />
                    <input type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} className={inputCls} />
                </div>
            </div>

            {/* Orders table */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px]">
                        <thead className="bg-gray-50 border-b border-gray-200">
                            <tr>
                                {['Order', 'Customer', 'Date', 'Amount', 'Payment', 'Status', ''].map((h) => (
                                    <th key={h} className="text-left py-3 px-4 text-xs font-medium text-gray-500 uppercase">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                            {loading ? (
                                <tr><td colSpan={7} className="py-10 text-center text-gray-400 text-sm">Loading...</td></tr>
                            ) : orders.length === 0 ? (
                                <tr><td colSpan={7} className="py-10 text-center text-gray-400 text-sm">No orders found</td></tr>
                            ) : orders.map((o) => (
                                <tr key={o._id} className="hover:bg-gray-50">
                                    <td className="py-3 px-4 text-xs font-mono text-gray-800">{o.orderId}</td>
                                    <td className="py-3 px-4 text-sm text-gray-700">{o.user?.name || o.shippingAddress?.fullName}</td>
                                    <td className="py-3 px-4 text-sm text-gray-500">{fmtDate(o.createdAt)}</td>
                                    <td className="py-3 px-4 text-sm font-medium">{money(o.totalAmount)}</td>
                                    <td className="py-3 px-4 text-xs">
                                        <span className="uppercase text-gray-500">{o.paymentMethod}</span>{' '}
                                        <span className={`px-2 py-0.5 rounded capitalize ${paymentColors[o.paymentStatus]}`}>{o.paymentStatus}</span>
                                    </td>
                                    <td className="py-3 px-4">
                                        {NEXT_STATUS[o.status].length === 0 ? (
                                            <Badge value={o.status} map={statusColors} />
                                        ) : (
                                            <select
                                                value={o.status}
                                                disabled={updatingId === o.orderId}
                                                onChange={(e) => changeStatus(o, e.target.value)}
                                                className={`px-2.5 py-1 text-xs font-medium rounded-full border capitalize cursor-pointer outline-none disabled:opacity-50 ${statusColors[o.status]}`}
                                            >
                                                <option value={o.status}>{o.status}</option>
                                                {NEXT_STATUS[o.status].map((s) => (
                                                    <option key={s} value={s}>{s}</option>
                                                ))}
                                            </select>
                                        )}
                                    </td>
                                    <td className="py-3 px-4">
                                        <button onClick={() => setSelected(o.orderId)} className="text-sm text-blue-600 hover:underline">Manage</button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                <div className="bg-gray-50 px-4 py-3 border-t border-gray-200 flex items-center justify-between">
                    <p className="text-sm text-gray-500">{pagination.total} orders</p>
                    <div className="flex items-center gap-2">
                        <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}
                            className="p-1.5 border rounded-lg disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
                        <span className="text-sm text-gray-600">Page {pagination.page} of {pagination.pages}</span>
                        <button disabled={page >= pagination.pages} onClick={() => setPage((p) => p + 1)}
                            className="p-1.5 border rounded-lg disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button>
                    </div>
                </div>
            </div>

            {selected && <OrderModal orderId={selected} onClose={closeModal} onChanged={refresh} />}
        </div>
    );
};

export default OrderStatistics;
