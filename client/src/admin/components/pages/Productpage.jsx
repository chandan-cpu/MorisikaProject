import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    Plus, Edit, Trash2, Search, X, Upload, Star, ChevronLeft, ChevronRight, Eye, EyeOff,
} from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../../axios';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const errMsg = (e, fallback) => e?.response?.data?.msg || fallback;
const imgUrl = (img) => (typeof img === 'string' ? img : img?.url);
const MAX_IMAGES = 10;

const Productpage = () => {
    const [products, setProducts] = useState([]);
    const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [categories, setCategories] = useState([]);

    // Filters
    const [searchInput, setSearchInput] = useState('');
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState('');
    const [status, setStatus] = useState('');

    // Modals
    const [modalOpen, setModalOpen] = useState(false);
    const [editingProduct, setEditingProduct] = useState(null);
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [productToDelete, setProductToDelete] = useState(null);
    const [deleting, setDeleting] = useState(false);
    const [zoomImage, setZoomImage] = useState(null);

    const [formData, setFormData] = useState({
        name: '', description: '', price: '', discountPrice: '', category: '',
        brand: '', stock: '', featured: false, isActive: true,
    });
    const [existingImages, setExistingImages] = useState([]); // URLs kept from the DB
    const [newFiles, setNewFiles] = useState([]); // { file, preview }
    const [errors, setErrors] = useState({});
    const [saving, setSaving] = useState(false);
    const fileInputRef = useRef(null);

    const loadCategories = useCallback(async () => {
        try {
            const { data } = await api.get('/admin/categories');
            setCategories(data.categories.filter((c) => c.isActive));
        } catch {
            // Non-fatal: the form just falls back to a free-text input
        }
    }, []);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const params = { page, limit: 12 };
            if (search) params.search = search;
            if (category) params.category = category;
            if (status) params.status = status;
            const { data } = await api.get('/admin/products', { params });
            setProducts(data.products);
            setPagination({ page: data.page, pages: data.pages, total: data.total });
        } catch (e) {
            toast.error(errMsg(e, 'Failed to load products'));
        } finally {
            setLoading(false);
        }
    }, [page, search, category, status]);

    useEffect(() => { load(); }, [load]);
    useEffect(() => { loadCategories(); }, [loadCategories]);

    // Debounce the search box
    useEffect(() => {
        const t = setTimeout(() => {
            setSearch((prev) => (prev === searchInput ? prev : searchInput));
            setPage(1);
        }, 400);
        return () => clearTimeout(t);
    }, [searchInput]);

    // ---------- Form ----------

    const openCreate = () => {
        setEditingProduct(null);
        setFormData({
            name: '', description: '', price: '', discountPrice: '', category: categories[0]?.name || '',
            brand: '', stock: '', featured: false, isActive: true,
        });
        setExistingImages([]);
        setNewFiles([]);
        setErrors({});
        setModalOpen(true);
    };

    const openEdit = (product) => {
        setEditingProduct(product);
        setFormData({
            name: product.name || '',
            description: product.description || '',
            price: product.price ?? '',
            discountPrice: product.discountPrice ?? '',
            category: product.category || '',
            brand: product.brand || '',
            stock: product.stock ?? '',
            featured: !!product.featured,
            isActive: product.isActive !== false,
        });
        setExistingImages((product.images || []).map(imgUrl).filter(Boolean));
        setNewFiles([]);
        setErrors({});
        setModalOpen(true);
    };

    const closeModal = () => {
        setModalOpen(false);
        setEditingProduct(null);
        setErrors({});
    };

    const handleInputChange = (e) => {
        const { name, value, type, checked } = e.target;
        setFormData((f) => ({ ...f, [name]: type === 'checkbox' ? checked : value }));
    };

    const totalImages = existingImages.length + newFiles.length;

    const addFiles = (fileList) => {
        const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
        if (!files.length) return toast.error('Only image files are allowed');
        const room = MAX_IMAGES - totalImages;
        if (room <= 0) return toast.error(`Maximum ${MAX_IMAGES} images`);
        const picked = files.slice(0, room);
        setNewFiles((prev) => [
            ...prev,
            ...picked.map((file) => ({ file, preview: URL.createObjectURL(file) })),
        ]);
        if (picked.length < files.length) toast.warn(`Only ${MAX_IMAGES} images allowed, extras skipped`);
    };

    const removeExisting = (url) => setExistingImages((prev) => prev.filter((u) => u !== url));
    const removeNew = (idx) => {
        setNewFiles((prev) => {
            URL.revokeObjectURL(prev[idx].preview);
            return prev.filter((_, i) => i !== idx);
        });
    };

    const validate = () => {
        const newErrors = {};
        if (!formData.name.trim()) newErrors.name = 'Name is required';
        if (!formData.description.trim()) newErrors.description = 'Description is required';
        if (!formData.price || Number(formData.price) <= 0) newErrors.price = 'Valid price is required';
        if (formData.discountPrice !== '' && (Number(formData.discountPrice) < 0 || Number(formData.discountPrice) >= Number(formData.price))) {
            newErrors.discountPrice = 'Must be 0 or more and below the price';
        }
        if (formData.stock === '' || Number(formData.stock) < 0) newErrors.stock = 'Valid stock is required';
        if (!formData.category.trim()) newErrors.category = 'Category is required';
        if (totalImages === 0) newErrors.images = 'Add at least one image';
        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!validate()) return;

        const fd = new FormData();
        fd.append('name', formData.name);
        fd.append('description', formData.description);
        fd.append('price', formData.price);
        fd.append('discountPrice', formData.discountPrice === '' ? 0 : formData.discountPrice);
        fd.append('category', formData.category);
        fd.append('brand', formData.brand);
        fd.append('stock', formData.stock);
        fd.append('featured', String(formData.featured));
        fd.append('isActive', String(formData.isActive));
        if (editingProduct) fd.append('keepImages', JSON.stringify(existingImages));
        newFiles.forEach(({ file }) => fd.append('images', file));

        setSaving(true);
        try {
            if (editingProduct) {
                await api.put(`/product/update/${editingProduct._id}`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
                toast.success('Product updated successfully!');
            } else {
                await api.post('/product/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
                toast.success('Product created successfully!');
            }
            closeModal();
            load();
        } catch (error) {
            toast.error(errMsg(error, 'Failed to save product'));
        } finally {
            setSaving(false);
        }
    };

    // ---------- Actions ----------

    const toggleActive = async (product) => {
        try {
            await api.put(`/product/update/${product._id}`, { isActive: !product.isActive });
            toast.success(product.isActive ? 'Product hidden from store' : 'Product is now visible');
            load();
        } catch (e) {
            toast.error(errMsg(e, 'Failed to update product'));
        }
    };

    const confirmDelete = async () => {
        if (!productToDelete) return;
        setDeleting(true);
        try {
            await api.delete(`/product/delete/${productToDelete._id}`);
            toast.success('Product deleted successfully!');
            setDeleteModalOpen(false);
            setProductToDelete(null);
            load();
        } catch (e) {
            toast.error(errMsg(e, 'Failed to delete product'));
        } finally {
            setDeleting(false);
        }
    };

    const inputCls = 'px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500';
    const labelCls = 'block text-sm font-medium mb-1';
    const errCls = 'text-red-500 text-xs mt-1';

    return (
        <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
            {/* Header */}
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
                <div>
                    <h1 className="text-2xl font-bold text-gray-800">Product Management</h1>
                    <p className="text-gray-500 mt-1 text-sm">Manage your products and store visibility</p>
                </div>
                <button onClick={openCreate}
                    className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2">
                    <Plus className="w-4 h-4" /> Add Product
                </button>
            </div>

            {/* Search & filters */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-4 flex flex-col gap-3 lg:flex-row">
                <div className="relative flex-1">
                    <Search className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" />
                    <input type="text" placeholder="Search by name, category, brand or description..."
                        value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                        className={`${inputCls} pl-9 w-full`} />
                </div>
                <select value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} className={inputCls}>
                    <option value="">All categories</option>
                    {categories.map((c) => <option key={c._id} value={c.name}>{c.name}</option>)}
                </select>
                <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={inputCls}>
                    <option value="">All status</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                </select>
            </div>

            {/* Products grid */}
            {loading ? (
                <p className="text-center text-gray-400 py-16 text-sm">Loading products...</p>
            ) : products.length === 0 ? (
                <p className="text-center text-gray-400 py-16 text-sm">No products found</p>
            ) : (
                <>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {products.map((product) => {
                            const firstImg = imgUrl(product.images?.[0]);
                            return (
                                <div key={product._id}
                                    className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden hover:shadow-md transition-all">
                                    {/* Product image */}
                                    <div className="h-48 overflow-hidden bg-gray-100 cursor-pointer relative"
                                        onClick={() => firstImg && setZoomImage(firstImg)}>
                                        {firstImg ? (
                                            <img src={firstImg} alt={product.name}
                                                className="w-full h-full object-cover hover:scale-110 transition-transform duration-300" />
                                        ) : (
                                            <div className="w-full h-full flex items-center justify-center text-gray-300">No image</div>
                                        )}
                                        <div className="absolute top-2 left-2 flex gap-1.5">
                                            {product.featured && (
                                                <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-amber-100 text-amber-800 border border-amber-200">Featured</span>
                                            )}
                                            {product.discountPrice > 0 && (
                                                <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-green-100 text-green-800 border border-green-200">On sale</span>
                                            )}
                                        </div>
                                        {product.images?.length > 1 && (
                                            <span className="absolute bottom-2 right-2 px-2 py-0.5 text-xs rounded bg-black/60 text-white">
                                                {product.images.length} photos
                                            </span>
                                        )}
                                    </div>

                                    {/* Product info */}
                                    <div className="p-4">
                                        <div className="flex justify-between items-start mb-1">
                                            <h3 className="font-semibold text-gray-800">{product.name}</h3>
                                            <span className={`px-2 py-1 text-xs font-medium rounded-full ${
                                                product.isActive !== false
                                                    ? 'bg-green-100 text-green-800'
                                                    : 'bg-gray-100 text-gray-600'
                                            }`}>
                                                {product.isActive !== false ? 'Active' : 'Inactive'}
                                            </span>
                                        </div>
                                        <p className="text-sm text-gray-500 mb-2">
                                            {product.category}{product.brand ? ` · ${product.brand}` : ''}
                                        </p>

                                        <div className="flex justify-between items-center mb-2">
                                            <div>
                                                {product.discountPrice > 0 ? (
                                                    <span className="text-lg font-bold text-blue-600">
                                                        {money(product.discountPrice)}{' '}
                                                        <span className="text-sm text-gray-400 line-through font-normal">{money(product.price)}</span>
                                                    </span>
                                                ) : (
                                                    <span className="text-lg font-bold text-blue-600">{money(product.price)}</span>
                                                )}
                                            </div>
                                            <span className="text-sm text-gray-500">Stock: <b>{product.stock}</b></span>
                                        </div>

                                        <div className="flex items-center gap-2 mb-3 text-xs text-gray-500">
                                            <Star className="w-3.5 h-3.5 text-amber-400" />
                                            <span>{product.rating || 0} rating</span>
                                            <span>·</span>
                                            <span>{product.feedbackCount || 0} reviews</span>
                                        </div>

                                        <p className="text-sm text-gray-600 mb-4 line-clamp-2">{product.description}</p>

                                        {/* Actions */}
                                        <div className="flex gap-2">
                                            <button onClick={() => openEdit(product)}
                                                className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors text-sm">
                                                <Edit className="w-4 h-4" /> Edit
                                            </button>
                                            <button onClick={() => toggleActive(product)}
                                                title={product.isActive !== false ? 'Hide from store' : 'Show in store'}
                                                className="px-3 py-2 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-100 transition-colors">
                                                {product.isActive !== false ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                                            </button>
                                            <button onClick={() => { setProductToDelete(product); setDeleteModalOpen(true); }}
                                                className="px-3 py-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors">
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Pagination */}
                    <div className="bg-white rounded-xl shadow-sm border border-gray-200 px-4 py-3 mt-4 flex items-center justify-between">
                        <p className="text-sm text-gray-500">{pagination.total} products</p>
                        <div className="flex items-center gap-2">
                            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}
                                className="p-1.5 border rounded-lg disabled:opacity-40"><ChevronLeft className="w-4 h-4" /></button>
                            <span className="text-sm text-gray-600">Page {pagination.page} of {pagination.pages}</span>
                            <button disabled={page >= pagination.pages} onClick={() => setPage((p) => p + 1)}
                                className="p-1.5 border rounded-lg disabled:opacity-40"><ChevronRight className="w-4 h-4" /></button>
                        </div>
                    </div>
                </>
            )}

            {/* Add/Edit Product Modal */}
            {modalOpen && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={closeModal}>
                    <div className="bg-white rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between p-6 border-b sticky top-0 bg-white">
                            <h2 className="text-xl font-semibold">{editingProduct ? 'Edit Product' : 'Add New Product'}</h2>
                            <button onClick={closeModal} className="p-2 hover:bg-gray-100 rounded-lg"><X className="w-5 h-5" /></button>
                        </div>

                        <form onSubmit={handleSubmit} className="p-6 space-y-4">
                            <div className="grid grid-cols-2 gap-4">
                                <div className="col-span-2">
                                    <label className={labelCls}>Product Name</label>
                                    <input type="text" value={formData.name} onChange={handleInputChange} name="name"
                                        className={`${inputCls} w-full`} />
                                    {errors.name && <p className={errCls}>{errors.name}</p>}
                                </div>

                                <div className="col-span-2">
                                    <label className={labelCls}>Description</label>
                                    <textarea value={formData.description} onChange={handleInputChange} name="description" rows="3"
                                        className={`${inputCls} w-full`} />
                                    {errors.description && <p className={errCls}>{errors.description}</p>}
                                </div>

                                <div>
                                    <label className={labelCls}>Price (₹)</label>
                                    <input type="number" min="0" value={formData.price} onChange={handleInputChange} name="price"
                                        className={`${inputCls} w-full`} />
                                    {errors.price && <p className={errCls}>{errors.price}</p>}
                                </div>

                                <div>
                                    <label className={labelCls}>Discount Price (₹) — 0 for none</label>
                                    <input type="number" min="0" value={formData.discountPrice} onChange={handleInputChange} name="discountPrice"
                                        className={`${inputCls} w-full`} />
                                    {errors.discountPrice && <p className={errCls}>{errors.discountPrice}</p>}
                                </div>

                                <div>
                                    <label className={labelCls}>Category</label>
                                    <select value={formData.category} onChange={handleInputChange} name="category" className={`${inputCls} w-full`}>
                                        <option value="">Select category</option>
                                        {categories.map((c) => <option key={c._id} value={c.name}>{c.name}</option>)}
                                    </select>
                                    {errors.category && <p className={errCls}>{errors.category}</p>}
                                    <p className="text-xs text-gray-400 mt-1">Manage categories in the Categories page</p>
                                </div>

                                <div>
                                    <label className={labelCls}>Brand (optional)</label>
                                    <input type="text" value={formData.brand} onChange={handleInputChange} name="brand"
                                        placeholder="e.g. Morisika" className={`${inputCls} w-full`} />
                                </div>

                                <div>
                                    <label className={labelCls}>Stock</label>
                                    <input type="number" min="0" value={formData.stock} onChange={handleInputChange} name="stock"
                                        className={`${inputCls} w-full`} />
                                    {errors.stock && <p className={errCls}>{errors.stock}</p>}
                                </div>

                                <div className="flex items-center gap-6">
                                    <label className="flex items-center gap-2 text-sm font-medium">
                                        <input type="checkbox" checked={formData.featured} onChange={handleInputChange} name="featured" />
                                        Featured product
                                    </label>
                                    <label className="flex items-center gap-2 text-sm font-medium">
                                        <input type="checkbox" checked={formData.isActive} onChange={handleInputChange} name="isActive" />
                                        Visible in store
                                    </label>
                                </div>

                                <div className="col-span-2">
                                    <label className={labelCls}>Product Images ({totalImages}/{MAX_IMAGES})</label>

                                    {/* Existing images */}
                                    {existingImages.length > 0 && (
                                        <div className="flex flex-wrap gap-3 mb-3">
                                            {existingImages.map((url) => (
                                                <div key={url} className="relative">
                                                    <img src={url} alt="" className="h-20 w-20 rounded-lg object-cover border border-gray-200" />
                                                    <button type="button" onClick={() => removeExisting(url)}
                                                        className="absolute -top-2 -right-2 bg-red-600 text-white rounded-full p-0.5 hover:bg-red-700">
                                                        <X className="w-3 h-3" />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {/* New images */}
                                    {newFiles.length > 0 && (
                                        <div className="flex flex-wrap gap-3 mb-3">
                                            {newFiles.map((f, i) => (
                                                <div key={i} className="relative">
                                                    <img src={f.preview} alt="" className="h-20 w-20 rounded-lg object-cover border border-gray-200" />
                                                    <button type="button" onClick={() => removeNew(i)}
                                                        className="absolute -top-2 -right-2 bg-red-600 text-white rounded-full p-0.5 hover:bg-red-700">
                                                        <X className="w-3 h-3" />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    <div className="border-2 border-dashed rounded-lg p-4 text-center">
                                        <button type="button" onClick={() => fileInputRef.current?.click()} className="cursor-pointer block w-full">
                                            <Upload className="w-8 h-8 mx-auto text-gray-400 mb-2" />
                                            <span className="text-sm text-gray-500">Click to upload images (up to {MAX_IMAGES})</span>
                                        </button>
                                        <input ref={fileInputRef} type="file" accept="image/*" multiple
                                            onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} className="hidden" />
                                    </div>
                                    {errors.images && <p className={errCls}>{errors.images}</p>}
                                </div>
                            </div>

                            <div className="flex gap-3 pt-2">
                                <button type="submit" disabled={saving}
                                    className="flex-1 bg-blue-600 text-white py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50">
                                    {saving ? 'Saving...' : editingProduct ? 'Update Product' : 'Add Product'}
                                </button>
                                <button type="button" onClick={closeModal}
                                    className="flex-1 bg-gray-100 text-gray-700 py-2 rounded-lg hover:bg-gray-200">
                                    Cancel
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Delete Confirmation Modal */}
            {deleteModalOpen && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setDeleteModalOpen(false)}>
                    <div className="bg-white rounded-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-lg font-semibold mb-4">Confirm Delete</h3>
                        <p className="text-gray-600 mb-6">
                            Are you sure you want to delete "{productToDelete?.name}"? Its images will be removed from Cloudinary too.
                            This action cannot be undone.
                        </p>
                        <div className="flex gap-3">
                            <button onClick={confirmDelete} disabled={deleting}
                                className="flex-1 bg-red-600 text-white py-2 rounded-lg hover:bg-red-700 disabled:opacity-50">
                                {deleting ? 'Deleting...' : 'Delete'}
                            </button>
                            <button onClick={() => setDeleteModalOpen(false)}
                                className="flex-1 bg-gray-100 py-2 rounded-lg hover:bg-gray-200">
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Image Zoom Modal */}
            {zoomImage && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 cursor-pointer" onClick={() => setZoomImage(null)}>
                    <div className="relative max-w-4xl max-h-[90vh] w-full flex items-center justify-center">
                        <button onClick={() => setZoomImage(null)} className="absolute -top-10 right-0 text-white hover:text-gray-300">
                            <X className="w-8 h-8" />
                        </button>
                        <img src={zoomImage} alt="Zoomed product"
                            className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl"
                            onClick={(e) => e.stopPropagation()} />
                    </div>
                </div>
            )}
        </div>
    );
};

export default Productpage;
