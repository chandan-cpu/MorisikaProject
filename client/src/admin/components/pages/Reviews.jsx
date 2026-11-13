import React, { useCallback, useEffect, useState } from 'react';
import { Search, Star, Trash2, Package, ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../../axios';

const errMsg = (e, fallback) => e?.response?.data?.msg || fallback;
const fmt = (d) =>
    d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';

const Stars = ({ rating }) => (
    <div className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map((i) => (
            <Star key={i} className={`w-4 h-4 ${i <= rating ? 'text-amber-400 fill-amber-400' : 'text-gray-300'}`} />
        ))}
    </div>
);

const Reviews = () => {
    const [reviews, setReviews] = useState([]);
    const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);

    // Filters
    const [searchInput, setSearchInput] = useState('');
    const [search, setSearch] = useState('');
    const [rating, setRating] = useState('');

    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const [zoomImage, setZoomImage] = useState(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const params = { page, limit: 10 };
            if (search) params.search = search;
            if (rating) params.rating = rating;
            const { data } = await api.get('/admin/reviews', { params });
            setReviews(data.reviews);
            setPagination({ page: data.page, pages: data.pages, total: data.total });
        } catch (e) {
            toast.error(errMsg(e, 'Failed to load reviews'));
        } finally {
            setLoading(false);
        }
    }, [page, search, rating]);

    useEffect(() => { load(); }, [load]);

    // Debounce search
    useEffect(() => {
        const t = setTimeout(() => {
            setSearch((prev) => (prev === searchInput ? prev : searchInput));
            setPage(1);
        }, 400);
        return () => clearTimeout(t);
    }, [searchInput]);

    const confirmDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await api.delete(`/admin/reviews/${deleteTarget.productId}/${deleteTarget.feedbackId}`);
            toast.success('Review deleted');
            setDeleteTarget(null);
            load();
        } catch (e) {
            toast.error(errMsg(e, 'Failed to delete review'));
        } finally {
            setDeleting(false);
        }
    };

    const inputCls = 'px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500';

    return (
        <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
            <div className="mb-6">
                <h1 className="text-2xl font-bold text-gray-800">Reviews</h1>
                <p className="text-gray-500 mt-1 text-sm">Moderate customer feedback on your products</p>
            </div>

            {/* Filters */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-4 flex flex-col gap-3 lg:flex-row">
                <div className="relative flex-1">
                    <Search className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                    <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                        placeholder="Search product name or review text..."
                        className={`${inputCls} pl-9 w-full`} />
                </div>
                <select value={rating} onChange={(e) => { setRating(e.target.value); setPage(1); }} className={inputCls}>
                    <option value="">All ratings</option>
                    {[5, 4, 3, 2, 1].map((r) => <option key={r} value={r}>{r} star</option>)}
                </select>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                {loading ? (
                    <p className="py-16 text-center text-gray-400 text-sm">Loading reviews...</p>
                ) : reviews.length === 0 ? (
                    <p className="py-16 text-center text-gray-400 text-sm">No reviews found</p>
                ) : (
                    <ul className="divide-y divide-gray-200">
                        {reviews.map((r) => (
                            <li key={`${r.productId}-${r.feedbackId}`} className="p-4 hover:bg-gray-50 flex gap-4">
                                {r.img ? (
                                    <img src={r.img} alt="Review"
                                        className="w-16 h-16 rounded-lg object-cover border border-gray-200 cursor-pointer shrink-0"
                                        onClick={() => setZoomImage(r.img)} />
                                ) : (
                                    <div className="w-16 h-16 rounded-lg bg-gray-100 flex items-center justify-center shrink-0">
                                        <Package className="w-6 h-6 text-gray-300" />
                                    </div>
                                )}
                                <div className="flex-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Stars rating={r.rating} />
                                        <span className="text-sm font-medium text-gray-800">{r.productName}</span>
                                        <span className="text-xs text-gray-400">· {fmt(r.createdAt)}</span>
                                    </div>
                                    {r.comment && <p className="text-sm text-gray-600 mt-1">{r.comment}</p>}
                                    <p className="text-xs text-gray-400 mt-1">
                                        {r.user?.name ? `By ${r.user.name}` : 'Unknown user'}
                                        {r.user?.email ? ` · ${r.user.email}` : ''}
                                    </p>
                                </div>
                                <button onClick={() => setDeleteTarget(r)}
                                    title="Delete review"
                                    className="self-start p-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 shrink-0">
                                    <Trash2 className="w-4 h-4" />
                                </button>
                            </li>
                        ))}
                    </ul>
                )}

                <div className="bg-gray-50 px-4 py-3 border-t border-gray-200 flex items-center justify-between">
                    <p className="text-sm text-gray-500">{pagination.total} reviews</p>
                    <div className="flex items-center gap-2">
                        <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}
                            className="p-1.5 border rounded-lg disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
                        <span className="text-sm text-gray-600">Page {pagination.page} of {pagination.pages}</span>
                        <button disabled={page >= pagination.pages} onClick={() => setPage((p) => p + 1)}
                            className="p-1.5 border rounded-lg disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button>
                    </div>
                </div>
            </div>

            {/* Delete confirm */}
            {deleteTarget && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setDeleteTarget(null)}>
                    <div className="bg-white rounded-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-lg font-semibold mb-4">Delete review</h3>
                        <p className="text-gray-600 mb-6">
                            Remove this {deleteTarget.rating}-star review of "{deleteTarget.productName}"?
                            The average product rating will be recalculated.
                        </p>
                        <div className="flex gap-3">
                            <button onClick={confirmDelete} disabled={deleting}
                                className="flex-1 bg-red-600 text-white py-2 rounded-lg hover:bg-red-700 disabled:opacity-50">
                                {deleting ? 'Deleting...' : 'Delete'}
                            </button>
                            <button onClick={() => setDeleteTarget(null)}
                                className="flex-1 bg-gray-100 py-2 rounded-lg hover:bg-gray-200">
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Image zoom */}
            {zoomImage && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 cursor-pointer" onClick={() => setZoomImage(null)}>
                    <img src={zoomImage} alt="Review"
                        className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl"
                        onClick={(e) => e.stopPropagation()} />
                </div>
            )}
        </div>
    );
};

export default Reviews;
