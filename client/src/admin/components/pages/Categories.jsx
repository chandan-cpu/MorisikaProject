import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Edit, Trash2, X, Tags } from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../../axios';

const errMsg = (e, fallback) => e?.response?.data?.msg || fallback;
const fmt = (d) =>
    new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const Categories = () => {
    const [categories, setCategories] = useState([]);
    const [loading, setLoading] = useState(true);

    // Modal state
    const [modalOpen, setModalOpen] = useState(false);
    const [editing, setEditing] = useState(null); // null = create
    const [name, setName] = useState('');
    const [isActive, setIsActive] = useState(true);
    const [saving, setSaving] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const { data } = await api.get('/admin/categories');
            setCategories(data.categories);
        } catch (e) {
            toast.error(errMsg(e, 'Failed to load categories'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const openCreate = () => {
        setEditing(null);
        setName('');
        setIsActive(true);
        setModalOpen(true);
    };

    const openEdit = (cat) => {
        setEditing(cat);
        setName(cat.name);
        setIsActive(cat.isActive !== false);
        setModalOpen(true);
    };

    const submit = async (e) => {
        e.preventDefault();
        if (!name.trim()) return toast.error('Category name is required');
        setSaving(true);
        try {
            if (editing) {
                await api.patch(`/admin/categories/${editing._id}`, { name: name.trim(), isActive });
                toast.success('Category updated');
            } else {
                await api.post('/admin/categories', { name: name.trim() });
                toast.success('Category created');
            }
            setModalOpen(false);
            load();
        } catch (error) {
            toast.error(errMsg(error, 'Failed to save category'));
        } finally {
            setSaving(false);
        }
    };

    const confirmDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            await api.delete(`/admin/categories/${deleteTarget._id}`);
            toast.success('Category deleted');
            setDeleteTarget(null);
            load();
        } catch (e) {
            toast.error(errMsg(e, 'Failed to delete category'));
            setDeleteTarget(null);
        } finally {
            setDeleting(false);
        }
    };

    const inputCls = 'px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500';

    return (
        <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
                <div>
                    <h1 className="text-2xl font-bold text-gray-800">Categories</h1>
                    <p className="text-gray-500 mt-1 text-sm">
                        Categories used in the product form and store filters. Renaming a category also updates its products.
                    </p>
                </div>
                <button onClick={openCreate}
                    className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2">
                    <Plus className="w-4 h-4" /> Add Category
                </button>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px]">
                        <thead className="bg-gray-50 border-b border-gray-200">
                            <tr>
                                {['Category', 'Products', 'Status', 'Created', ''].map((h) => (
                                    <th key={h} className="text-left py-3 px-4 text-xs font-medium text-gray-500 uppercase">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                            {loading ? (
                                <tr><td colSpan={5} className="py-10 text-center text-gray-400 text-sm">Loading...</td></tr>
                            ) : categories.length === 0 ? (
                                <tr><td colSpan={5} className="py-10 text-center text-gray-400 text-sm">No categories yet — add your first one</td></tr>
                            ) : categories.map((c) => (
                                <tr key={c._id} className="hover:bg-gray-50">
                                    <td className="py-3 px-4">
                                        <span className="flex items-center gap-2 text-sm font-medium text-gray-800">
                                            <Tags className="w-4 h-4 text-gray-400" /> {c.name}
                                        </span>
                                    </td>
                                    <td className="py-3 px-4 text-sm text-gray-500">{c.productCount ?? 0}</td>
                                    <td className="py-3 px-4">
                                        <span className={`px-2.5 py-1 text-xs font-medium rounded-full border ${
                                            c.isActive !== false
                                                ? 'bg-green-100 text-green-800 border-green-200'
                                                : 'bg-gray-100 text-gray-600 border-gray-200'
                                        }`}>
                                            {c.isActive !== false ? 'Active' : 'Inactive'}
                                        </span>
                                    </td>
                                    <td className="py-3 px-4 text-sm text-gray-500">{fmt(c.createdAt)}</td>
                                    <td className="py-3 px-4">
                                        <div className="flex gap-2 justify-end">
                                            <button onClick={() => openEdit(c)}
                                                className="flex items-center gap-1 px-2.5 py-1.5 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 text-sm">
                                                <Edit className="w-3.5 h-3.5" /> Edit
                                            </button>
                                            <button onClick={() => setDeleteTarget(c)}
                                                className="px-2.5 py-1.5 bg-red-50 text-red-600 rounded-lg hover:bg-red-100">
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Add/Edit modal */}
            {modalOpen && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setModalOpen(false)}>
                    <div className="bg-white rounded-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between mb-4">
                            <h2 className="text-lg font-semibold">{editing ? 'Edit Category' : 'Add Category'}</h2>
                            <button onClick={() => setModalOpen(false)} className="p-1 hover:bg-gray-100 rounded"><X className="w-5 h-5" /></button>
                        </div>
                        <form onSubmit={submit} className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium mb-1">Category name</label>
                                <input autoFocus type="text" value={name} onChange={(e) => setName(e.target.value)}
                                    placeholder="e.g. Birthday Gifts" className={`${inputCls} w-full`} />
                            </div>
                            {editing && (
                                <label className="flex items-center gap-2 text-sm font-medium">
                                    <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                                    Active (shown in product form)
                                </label>
                            )}
                            <div className="flex gap-3 pt-2">
                                <button type="submit" disabled={saving}
                                    className="flex-1 bg-blue-600 text-white py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50">
                                    {saving ? 'Saving...' : editing ? 'Update' : 'Add'}
                                </button>
                                <button type="button" onClick={() => setModalOpen(false)}
                                    className="flex-1 bg-gray-100 text-gray-700 py-2 rounded-lg hover:bg-gray-200">
                                    Cancel
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Delete confirm modal */}
            {deleteTarget && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setDeleteTarget(null)}>
                    <div className="bg-white rounded-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-lg font-semibold mb-4">Delete category</h3>
                        <p className="text-gray-600 mb-6">
                            Delete "{deleteTarget.name}"? You can only delete categories that no product is using.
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
        </div>
    );
};

export default Categories;
