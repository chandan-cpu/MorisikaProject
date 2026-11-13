import { useCallback, useEffect, useState } from 'react';
import { Boxes, AlertTriangle, PackageX, IndianRupee, Search, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../../axios';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const errMsg = (e, fallback) => e?.response?.data?.msg || fallback;
const fmt = (d) =>
    new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const stockState = (p) => {
    if (p.stock === 0) return { label: 'Out of stock', cls: 'bg-red-100 text-red-800 border-red-200' };
    if (p.stock <= (p.lowStockThreshold ?? 5)) return { label: 'Low stock', cls: 'bg-yellow-100 text-yellow-800 border-yellow-200' };
    return { label: 'In stock', cls: 'bg-green-100 text-green-800 border-green-200' };
};

const reasonLabel = {
    restock: 'Restock', adjustment: 'Adjustment', order: 'Order', order_cancelled: 'Order cancelled',
    damaged: 'Damaged / lost', returned: 'Customer return',
};

const Card = ({ icon: Icon, label, value, color }) => (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
        <div className={`inline-flex p-2.5 rounded-lg ${color}`}><Icon className="w-5 h-5 text-white" /></div>
        <p className="text-2xl font-bold text-gray-800 mt-3">{value}</p>
        <p className="text-sm text-gray-500">{label}</p>
    </div>
);

const StockModal = ({ product, onClose, onChanged }) => {
    const [mode, setMode] = useState('add');
    const [quantity, setQuantity] = useState('');
    const [reason, setReason] = useState('restock');
    const [note, setNote] = useState('');
    const [threshold, setThreshold] = useState(product.lowStockThreshold ?? 5);
    const [history, setHistory] = useState([]);
    const [busy, setBusy] = useState(false);
    const [current, setCurrent] = useState(product.stock);

    const loadHistory = useCallback(async () => {
        try {
            const { data } = await api.get(`/admin/inventory/${product._id}/history`);
            setHistory(data.history);
        } catch (e) {
            toast.error(errMsg(e, 'Failed to load history'));
        }
    }, [product._id]);

    useEffect(() => { loadHistory(); }, [loadHistory]);

    const submit = async (body, success) => {
        setBusy(true);
        try {
            const { data } = await api.patch(`/admin/inventory/${product._id}`, body);
            setCurrent(data.product.stock);
            toast.success(success);
            setQuantity('');
            setNote('');
            await loadHistory();
            onChanged();
        } catch (e) {
            toast.error(errMsg(e, 'Update failed'));
        } finally {
            setBusy(false);
        }
    };

    const applyStock = () => {
        if (quantity === '' || Number(quantity) < 0) return toast.error('Enter a quantity');
        submit({ mode, quantity: Number(quantity), reason, note }, 'Stock updated');
    };

    const inputCls = 'border rounded-lg px-3 py-2 text-sm w-full';

    return (
        <div className="fixed inset-0 bg-black/40 z-50 flex justify-end" onClick={onClose}>
            <div className="bg-white w-full max-w-md h-full overflow-y-auto p-5 space-y-5" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-start justify-between">
                    <div>
                        <h2 className="font-bold text-lg text-gray-800">{product.name}</h2>
                        <p className="text-sm text-gray-500">Current stock: <span className="font-bold text-gray-800">{current}</span></p>
                    </div>
                    <button onClick={onClose} className="p-1 hover:bg-gray-100 rounded"><X className="w-5 h-5" /></button>
                </div>

                <section className="space-y-2">
                    <h3 className="text-sm font-semibold text-gray-700">Adjust stock</h3>
                    <div className="grid grid-cols-3 gap-2">
                        {[['add', 'Add'], ['remove', 'Remove'], ['set', 'Set to']].map(([k, l]) => (
                            <button key={k} onClick={() => { setMode(k); setReason(k === 'add' ? 'restock' : 'adjustment'); }}
                                className={`py-1.5 rounded-lg text-sm border ${mode === k ? 'bg-blue-600 text-white border-blue-600' : 'hover:bg-gray-50'}`}>
                                {l}
                            </button>
                        ))}
                    </div>
                    <input type="number" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)}
                        placeholder="Quantity" className={inputCls} />
                    <select value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls}>
                        <option value="restock">Restock</option>
                        <option value="adjustment">Adjustment / count correction</option>
                        <option value="damaged">Damaged / lost</option>
                        <option value="returned">Customer return</option>
                    </select>
                    <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className={inputCls} />
                    <button disabled={busy} onClick={applyStock}
                        className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm disabled:opacity-50">Apply</button>
                </section>

                <section className="space-y-2">
                    <h3 className="text-sm font-semibold text-gray-700">Low stock alert level</h3>
                    <div className="flex gap-2">
                        <input type="number" min="0" value={threshold} onChange={(e) => setThreshold(e.target.value)} className={inputCls} />
                        <button disabled={busy} onClick={() => submit({ lowStockThreshold: Number(threshold) }, 'Alert level saved')}
                            className="px-3 border rounded-lg text-sm hover:bg-gray-50 disabled:opacity-50">Save</button>
                    </div>
                    <p className="text-xs text-gray-400">Flagged as low when stock is at or below this number.</p>
                </section>

                <section>
                    <h3 className="text-sm font-semibold text-gray-700 mb-2">Recent movements</h3>
                    {history.length === 0 ? <p className="text-sm text-gray-400">No movements recorded yet</p> : (
                        <ul className="divide-y text-sm">
                            {history.map((h) => (
                                <li key={h._id} className="py-2 flex justify-between gap-3">
                                    <div>
                                        <p className="text-gray-700">{reasonLabel[h.reason] || h.reason}
                                            {h.orderId ? <span className="font-mono text-xs text-gray-400"> · {h.orderId}</span> : null}
                                        </p>
                                        <p className="text-xs text-gray-400">
                                            {fmt(h.createdAt)}{h.by?.name ? ` · ${h.by.name}` : ''}{h.note ? ` · ${h.note}` : ''}
                                        </p>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <p className={`font-semibold ${h.change > 0 ? 'text-green-600' : 'text-red-600'}`}>
                                            {h.change > 0 ? '+' : ''}{h.change}
                                        </p>
                                        <p className="text-xs text-gray-400">{h.before} → {h.after}</p>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            </div>
        </div>
    );
};

const Inventory = () => {
    const [products, setProducts] = useState([]);
    const [summary, setSummary] = useState(null);
    const [filter, setFilter] = useState('all');
    const [searchInput, setSearchInput] = useState('');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
    const [loading, setLoading] = useState(true);
    const [selected, setSelected] = useState(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const { data } = await api.get('/admin/inventory', { params: { filter, search, page, limit: 15 } });
            setProducts(data.products);
            setSummary(data.summary);
            setPagination({ page: data.page, pages: data.pages, total: data.total });
        } catch (e) {
            toast.error(errMsg(e, 'Failed to load inventory'));
        } finally {
            setLoading(false);
        }
    }, [filter, search, page]);

    useEffect(() => { load(); }, [load]);

    useEffect(() => {
        const t = setTimeout(() => { setSearch(searchInput); setPage(1); }, 400);
        return () => clearTimeout(t);
    }, [searchInput]);

    const inputCls = 'px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500';

    return (
        <div className="w-full min-h-screen bg-gray-50 px-4 py-6 sm:px-6 lg:px-8">
            <div className="mb-6">
                <h1 className="text-xl sm:text-2xl font-bold text-gray-800">Inventory</h1>
                <p className="text-gray-500 mt-1 text-sm">Stock is deducted when an order is placed and returned if it is cancelled</p>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <Card icon={Boxes} color="bg-blue-500" label="Units in stock" value={summary ? summary.units : '-'} />
                <Card icon={IndianRupee} color="bg-indigo-500" label="Stock value" value={summary ? money(summary.stockValue) : '-'} />
                <Card icon={AlertTriangle} color="bg-yellow-500" label="Low stock" value={summary ? summary.lowStock : '-'} />
                <Card icon={PackageX} color="bg-red-500" label="Out of stock" value={summary ? summary.outOfStock : '-'} />
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-4 flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                    <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
                    <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                        placeholder="Search name, category or brand" className={`${inputCls} pl-9 w-full`} />
                </div>
                <div className="flex gap-2">
                    {[['all', 'All'], ['low', 'Low'], ['out', 'Out']].map(([k, l]) => (
                        <button key={k} onClick={() => { setFilter(k); setPage(1); }}
                            className={`px-4 py-2 rounded-lg text-sm border ${filter === k ? 'bg-blue-600 text-white border-blue-600' : 'hover:bg-gray-50'}`}>
                            {l}
                        </button>
                    ))}
                </div>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px]">
                        <thead className="bg-gray-50 border-b border-gray-200">
                            <tr>
                                {['Product', 'Category', 'Stock', 'Alert at', 'Status', ''].map((h) => (
                                    <th key={h} className="text-left py-3 px-4 text-xs font-medium text-gray-500 uppercase">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                            {loading ? (
                                <tr><td colSpan={6} className="py-10 text-center text-gray-400 text-sm">Loading...</td></tr>
                            ) : products.length === 0 ? (
                                <tr><td colSpan={6} className="py-10 text-center text-gray-400 text-sm">No products found</td></tr>
                            ) : products.map((p) => {
                                const st = stockState(p);
                                return (
                                    <tr key={p._id} className="hover:bg-gray-50">
                                        <td className="py-3 px-4">
                                            <div className="flex items-center gap-3">
                                                {p.images?.[0] && (
                                                    <img src={typeof p.images[0] === 'string' ? p.images[0] : p.images[0].url} alt=""
                                                        className="w-9 h-9 rounded object-cover bg-gray-100" />
                                                )}
                                                <span className="text-sm font-medium text-gray-800">{p.name}</span>
                                            </div>
                                        </td>
                                        <td className="py-3 px-4 text-sm text-gray-500">{p.category}</td>
                                        <td className="py-3 px-4 text-sm font-bold">{p.stock}</td>
                                        <td className="py-3 px-4 text-sm text-gray-500">{p.lowStockThreshold ?? 5}</td>
                                        <td className="py-3 px-4">
                                            <span className={`px-2.5 py-1 text-xs font-medium rounded-full border ${st.cls}`}>{st.label}</span>
                                        </td>
                                        <td className="py-3 px-4">
                                            <button onClick={() => setSelected(p)} className="text-sm text-blue-600 hover:underline">Adjust</button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <div className="bg-gray-50 px-4 py-3 border-t border-gray-200 flex items-center justify-between">
                    <p className="text-sm text-gray-500">{pagination.total} products</p>
                    <div className="flex items-center gap-2">
                        <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="p-1.5 border rounded-lg disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
                        <span className="text-sm text-gray-600">Page {pagination.page} of {pagination.pages}</span>
                        <button disabled={page >= pagination.pages} onClick={() => setPage((p) => p + 1)} className="p-1.5 border rounded-lg disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button>
                    </div>
                </div>
            </div>

            {selected && <StockModal key={selected._id} product={selected} onClose={() => setSelected(null)} onChanged={load} />}
        </div>
    );
};

export default Inventory;
