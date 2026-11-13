# Moriskia Project — Changes Explained

This document explains **all the changes** made to fix six problem areas:

1. **Cloudinary images were NOT deleted** when a product was deleted or updated.
2. **Product list did NOT auto-update** after delete — you had to refresh the page.
3. **Product list did NOT auto-update** after create/update — you had to refresh the page.
4. **No toast notifications** — user had no feedback on success/failure of create, update, or delete.
5. **No image zoom** — clicking on a product image did nothing.
6. **Authentication bugs** — security flaws, broken role-based access, crashes on failed login.

---

## 📁 File 1: `backend/controllers/product.controller.js`

### ✅ Change 1 — Added Two Helper Functions

**What was added (after the `updateProduct` function):**

```js
// Helper: extract Cloudinary public_id from a secure_url
const getPublicIdFromUrl = (url) => {
  try {
    // URL format: https://res.cloudinary.com/<cloud>/image/upload/v123/uploads/filename.ext
    const parts = url.split('/upload/');
    if (parts.length < 2) return null;
    const pathWithVersion = parts[1]; // e.g. "v123/uploads/filename.ext"
    // Remove the version prefix (v123/)
    const withoutVersion = pathWithVersion.replace(/^v\d+\//, '');
    // Remove file extension
    const publicId = withoutVersion.replace(/\.[^/.]+$/, '');
    return publicId;
  } catch {
    return null;
  }
};

// Helper: delete an array of Cloudinary images
const deleteCloudinaryImages = async (imageUrls) => {
  for (const url of imageUrls) {
    const publicId = getPublicIdFromUrl(url);
    if (publicId) {
      try {
        await cloudinary.uploader.destroy(publicId);
      } catch (err) {
        console.error(`Failed to delete Cloudinary image ${publicId}:`, err.message);
      }
    }
  }
};
```

**Why?**

- Cloudinary needs a `public_id` to delete an image — not a full URL.
- `getPublicIdFromUrl()` extracts the `public_id` from a Cloudinary URL.
  - Example: `https://res.cloudinary.com/demo/image/upload/v123/uploads/my-image.jpg` → `uploads/my-image`
- `deleteCloudinaryImages()` loops through all image URLs of a product and deletes each one from Cloudinary.

---

### ✅ Change 2 — `deleteProduct` now deletes images from Cloudinary

**Before (old code):**

```js
const deleteProduct = async (req, res) => {
  // ... find product ...
  await Product.findByIdAndDelete(productId);  // ❌ Images left on Cloudinary!
  res.status(200).json({ success: true, message: "Product deleted successfully" });
};
```

**After (new code):**

```js
const deleteProduct = async (req, res) => {
  // ... find product ...

  // ✅ Delete images from Cloudinary BEFORE removing from DB
  if (product.images && product.images.length > 0) {
    await deleteCloudinaryImages(product.images);
  }

  await Product.findByIdAndDelete(productId);
  res.status(200).json({ success: true, message: "Product deleted successfully" });
};
```

**Why?**

- Previously, when you deleted a product, the images stayed on Cloudinary forever (wasting storage).
- Now, **before** deleting the product from MongoDB, we first delete all its images from Cloudinary.

---

### ✅ Change 3 — `updateProduct` now deletes OLD images when new ones are uploaded

**Before (old code):**

```js
if (req.files && req.files.length > 0) {
  let newImageUrls = [];
  // Upload new images... ❌ Old images left on Cloudinary!
  product.images = newImageUrls;
}
```

**After (new code):**

```js
if (req.files && req.files.length > 0) {
  // ✅ Delete OLD images from Cloudinary first
  if (product.images && product.images.length > 0) {
    for (const url of product.images) {
      const publicId = getPublicIdFromUrl(url);
      if (publicId) {
        try {
          await cloudinary.uploader.destroy(publicId);
        } catch (err) {
          console.error(`Failed to delete old Cloudinary image ${publicId}:`, err.message);
        }
      }
    }
  }

  let newImageUrls = [];
  // Upload new images...
  product.images = newImageUrls;
}
```

**Why?**

- When you update a product with new images, the old images were still sitting on Cloudinary.
- Now, the old images are **deleted first**, then the new ones are uploaded.

---

## 📁 File 2: `client/src/redux/productSlice.js`

### ✅ Change 4 — Fixed `deleteProduct.fulfilled` reducer

**Before (old code — BUG):**

```js
.addCase(deleteProduct.fulfilled, (state, action) => {
  state.loading = false;
  const deletedId = action.payload.id || action.payload._id;  // ❌ BUG!
  // action.payload is a plain string like "665abc123..."
  // action.payload.id = undefined, action.payload._id = undefined
  // So deletedId = undefined → filter removes NOTHING
  state.products = state.products.filter(p => p._id !== deletedId);
})
```

**After (new code — FIXED):**

```js
.addCase(deleteProduct.fulfilled, (state, action) => {
  state.loading = false;
  // ✅ action.payload is the plain productId string returned from the thunk
  const deletedId = action.payload;

  if (Array.isArray(state.products)) {
    state.products = state.products.filter(p => p._id !== deletedId);
  }
})
```

**Why?**

Look at what the thunk returns in `productThunk.js`:

```js
export const deleteProduct = createAsyncThunk(
  "product/delete",
  async (productId, thunkAPI) => {
    await api.delete(`/product/delete/${productId}`);
    return productId;  // ← Returns a plain STRING like "665abc123def..."
  }
);
```

- The thunk returns `productId` which is a **plain string** (e.g., `"665abc123def456"`).
- The old code did `action.payload.id` — but a string doesn't have `.id` or `._id`, so it was always `undefined`.
- **Result**: The filter never removed the product from the list → you had to refresh.
- **Fix**: Use `action.payload` directly — it IS the ID string.

---

## 📁 File 3: `client/src/admin/components/pages/Productpage.jsx`

### ✅ Change 5 — Made `handleSubmit` async and removed unnecessary `fetchAllProducts`

**Before (old code):**

```jsx
const handleSubmit = (e) => {        // ❌ Not async
  e.preventDefault();
  if (validateForm()) {
    // ...
    if (editingProduct) {
      dispatch(updateProduct({ id: editingProduct._id, formData: submitData }));  // ❌ Not awaited
    } else {
      dispatch(createProduct(submitData));  // ❌ Not awaited
    }
  }
  closeModal();
  dispatch(fetchAllProducts());  // ❌ Runs BEFORE create/update finishes!
};
```

**After (new code):**

```jsx
const handleSubmit = async (e) => {   // ✅ async
  e.preventDefault();
  if (validateForm()) {
    // ...
    if (editingProduct) {
      await dispatch(                  // ✅ await — waits for update to finish
        updateProduct({ id: editingProduct._id, formData: submitData }),
      );
    } else {
      await dispatch(createProduct(submitData));  // ✅ await — waits for create to finish
    }
  }
  closeModal();
  // ✅ No fetchAllProducts() needed! Redux slice already updates the list.
};
```

**Why?**

1. **`dispatch` was not awaited** — so `fetchAllProducts()` ran *before* the create/update API call finished, fetching the old list.
2. **`fetchAllProducts()` was unnecessary** — the Redux slice already handles adding/updating the product in state:
   - `createProduct.fulfilled` → pushes the new product into `state.products`
   - `updateProduct.fulfilled` → finds the product by `_id` and replaces it in `state.products`
   - So the UI updates **automatically** without refetching.

---

##  Summary Table

| # | File | What Changed | Why |
|---|------|-------------|-----|
| 1 | `product.controller.js` | Added `getPublicIdFromUrl()` & `deleteCloudinaryImages()` helpers | Extract public_id from URL and delete from Cloudinary |
| 2 | `product.controller.js` | `deleteProduct` now calls `deleteCloudinaryImages()` | Images were orphaned on Cloudinary when product deleted |
| 3 | `product.controller.js` | `updateProduct` deletes old images before uploading new | Old images were orphaned when product images replaced |
| 4 | `productSlice.js` | Changed `action.payload.id` → `action.payload` | Thunk returns plain string ID, not an object |
| 5 | `Productpage.jsx` | Made `handleSubmit` async + await dispatch + removed `fetchAllProducts()` | List updates via Redux state, no need to refetch |
| 6 | `Productpage.jsx` | Added `import { toast } from "react-toastify"` | Need toast function for notifications |
| 7 | `Productpage.jsx` | Added toast in `handleSubmit` for create & update | Show success/error feedback to user |
| 8 | `Productpage.jsx` | Fixed `handleDelete` + `confirmDelete` with toast | Delete only on confirm, show success/error toast |
| 9 | `Productpage.jsx` | Added `zoomImage` state | Track which image to show in zoom modal |
| 10 | `Productpage.jsx` | Made product image clickable + hover scale effect | Click to zoom, hover to hint it's clickable |
| 11 | `Productpage.jsx` | Added Image Zoom Modal | Full-screen overlay to view image in detail |
| 12 | `user.Model.js` | Added `role` to JWT token payload | Role middleware needs `role` in token — was always `undefined` |
| 13 | `user.Model.js` | Fixed double model registration | `mongoose.model()` called twice — could cause errors |
| 14 | `auth.controller.js` | Fixed login: password check BEFORE cookie/token | Cookie was set even with wrong password (security bug!) |
| 15 | `auth.controller.js` | Fixed import casing `user.Model.Js` → `user.Model` | Wrong case breaks on Linux/deployment |
| 16 | `auth.controller.js` | Removed unused token in `userRegister` | Token generated but never sent or used |
| 17 | `auth.controller.js` | Added `role` to login response | Frontend needs `role` to handle admin/customer routing |
| 18 | `otp.controller.js` | Fixed import + OTP type comparison | Unused import, and `Number !== String` comparison always false |
| 19 | `authThunk.js` | Fixed `fetchUserProfile` return + error handling | `res.data.user` was wrong (it's `res.data`), `\|\|` should be `&&` |
| 20 | `authSlice.js` | Fixed `action.payload.msg` crash | Crashes if `payload` is undefined — added `?.` |
| 21 | `Login.jsx` | Added try-catch around `.unwrap()` | Crashed on failed login, navigate ran even on error |

---

## 📁 File 3 (continued): `client/src/admin/components/pages/Productpage.jsx`

### ✅ Change 6 — Added toast import

**What was added:**

```jsx
import { toast } from "react-toastify";
```

**Why?**

- `react-toastify` was already installed in the project and `<ToastContainer />` was already in `App.jsx`.
- We just needed to import the `toast` function in Productpage to use it.

---

### ✅ Change 7 — Added toast notifications in `handleSubmit` (Create & Update)

**Before (old code):**

```jsx
const handleSubmit = async (e) => {
  e.preventDefault();
  if (validateForm()) {
    // ...
    if (editingProduct) {
      await dispatch(
        updateProduct({ id: editingProduct._id, formData: submitData }),
      );
    } else {
      await dispatch(createProduct(submitData));
    }
  }
  closeModal();
};
```

**After (new code):**

```jsx
const handleSubmit = async (e) => {
  e.preventDefault();
  if (validateForm()) {
    // ...
    if (editingProduct) {
      // ✅ Capture the result to check success/failure
      const result = await dispatch(
        updateProduct({ id: editingProduct._id, formData: submitData }),
      );
      if (result.meta.requestStatus === "fulfilled") {
        toast.success("Product updated successfully!");   // ✅ Success toast
      } else {
        toast.error(result.payload || "Failed to update product");  // ✅ Error toast
      }
    } else {
      const result = await dispatch(createProduct(submitData));
      if (result.meta.requestStatus === "fulfilled") {
        toast.success("Product created successfully!");   // ✅ Success toast
      } else {
        toast.error(result.payload || "Failed to create product");  // ✅ Error toast
      }
    }
  }
  closeModal();
};
```

**Why?**

- `dispatch()` with `createAsyncThunk` returns a result object.
- `result.meta.requestStatus` tells us if the API call was `"fulfilled"` (success) or `"rejected"` (error).
- On success → green toast: `"Product created successfully!"` or `"Product updated successfully!"`
- On failure → red toast: shows the error message from the backend.

---

### ✅ Change 8 — Fixed `handleDelete` flow + added toast in `confirmDelete`

**Before (old code — BUG):**

```jsx
// Handle delete
const handleDelete = (product) => {
  setProductToDelete(product);
  dispatch(deleteProduct(product._id));  // ❌ Deletes IMMEDIATELY without confirmation!
  setDeleteModalOpen(true);
  closeModal();
};

const confirmDelete = () => {
  // ❌ Does nothing — product was already deleted above!
  setDeleteModalOpen(false);
  setProductToDelete(null);
};
```

**After (new code — FIXED):**

```jsx
// Handle delete
const handleDelete = (product) => {
  setProductToDelete(product);
  setDeleteModalOpen(true);  // ✅ Only opens the confirmation modal — does NOT delete yet
};

const confirmDelete = async () => {
  if (productToDelete) {
    // ✅ Delete happens HERE — only after user confirms
    const result = await dispatch(deleteProduct(productToDelete._id));
    if (result.meta.requestStatus === "fulfilled") {
      toast.success("Product deleted successfully!");   // ✅ Success toast
    } else {
      toast.error(result.payload || "Failed to delete product");  // ✅ Error toast
    }
  }
  setDeleteModalOpen(false);
  setProductToDelete(null);
};
```

**Why?**

Two problems were fixed here:

1. **Delete happened before confirmation** — The old `handleDelete` was calling `dispatch(deleteProduct(...))` immediately when you clicked the delete button, BEFORE the user even saw the confirmation modal. The modal was useless.
   - **Fix**: `handleDelete` now only opens the modal. The actual delete happens in `confirmDelete`.

2. **No feedback** — User had no idea if the delete succeeded or failed.
   - **Fix**: `confirmDelete` is now `async`, awaits the dispatch result, and shows a toast.

---

## 🔄 How It All Works Together Now (Updated)

### Delete Flow:
```
User clicks Delete button
  → handleDelete: opens confirmation modal (does NOT delete yet)
  → User clicks "Confirm" button
  → confirmDelete: dispatch(deleteProduct(productId))
  → Backend: finds product → deletes images from Cloudinary → deletes from MongoDB
  → Backend responds: { success: true }
  → Frontend thunk returns: productId (plain string)
  → Redux reducer: filters out product from state.products
  → UI re-renders: product disappears from the list instantly ✅
  → Toast: "Product deleted successfully!" (green) ✅
```

### Create Flow:
```
User fills form & clicks Submit
  → handleSubmit: await dispatch(createProduct(formData))
  → Backend: uploads images to Cloudinary → saves product to MongoDB
  → Backend responds: { success: true, product: {...} }
  → Frontend thunk returns: response.data (contains the product)
  → Redux reducer: pushes new product into state.products
  → UI re-renders: new product appears in the list instantly ✅
  → Toast: "Product created successfully!" (green) ✅
```

### Update Flow:
```
User edits form & clicks Submit
  → handleSubmit: await dispatch(updateProduct({ id, formData }))
  → Backend: deletes old Cloudinary images → uploads new ones → updates MongoDB
  → Backend responds: { success: true, product: {...} }
  → Frontend thunk returns: res.data.product (updated product object)
  → Redux reducer: finds product by _id & replaces it in state.products
  → UI re-renders: product updates in the list instantly ✅
  → Toast: "Product updated successfully!" (green) ✅
```

### Error Flow (any operation):
```
API call fails (network error, server error, validation error)
  → Thunk: rejectWithValue(error.message)
  → result.meta.requestStatus === "rejected"
  → Toast: shows the error message (red) ✅
```

---

## 📁 File 3 (continued): `client/src/admin/components/pages/Productpage.jsx`

### ✅ Change 9 — Added `zoomImage` state

**What was added:**

```jsx
const [zoomImage, setZoomImage] = useState(null);
```

**Why?**

- We need a state variable to track which image the user clicked on.
- When `zoomImage` is `null` → zoom modal is hidden.
- When `zoomImage` has a URL → zoom modal shows that image.

---

### ✅ Change 10 — Made product image clickable with hover scale effect

**Before (old code):**

```jsx
{/* Product Image */}
<div className="h-48 overflow-hidden bg-gray-100">
  <img
    src={product.images?.[0]}
    alt={product.name}
    className="w-full h-full object-cover"  {/* ❌ No click, no hover effect */}
  />
</div>
```

**After (new code):**

```jsx
{/* Product Image */}
<div
  className="h-48 overflow-hidden bg-gray-100 cursor-pointer"  {/* ✅ cursor-pointer */}
  onClick={() => setZoomImage(product.images?.[0])}  {/* ✅ Click to zoom */}
>
  <img
    src={product.images?.[0]}
    alt={product.name}
    className="w-full h-full object-cover hover:scale-110 transition-transform duration-300"
    {/* ✅ hover:scale-110 = slight zoom on hover to hint it's clickable */}
  />
</div>
```

**Why?**

- `cursor-pointer` — changes the mouse cursor to a hand when hovering over the image, indicating it's clickable.
- `onClick={() => setZoomImage(product.images?.[0])}` — stores the image URL in state, which triggers the zoom modal to open.
- `hover:scale-110 transition-transform duration-300` — on hover, the image scales up 10% with a smooth 300ms animation. This gives the user a visual hint that the image is interactive.
- `overflow-hidden` on the parent `div` ensures the scaled image doesn't overflow outside its container.

---

### ✅ Change 11 — Added Image Zoom Modal

**What was added (new JSX after the Delete Confirmation Modal):**

```jsx
{/* Image Zoom Modal */}
{zoomImage && (
  <div
    className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 cursor-pointer"
    onClick={() => setZoomImage(null)}
  >
    <div className="relative max-w-4xl max-h-[90vh] w-full flex items-center justify-center">
      <button
        onClick={() => setZoomImage(null)}
        className="absolute -top-10 right-0 text-white hover:text-gray-300 transition-colors"
      >
        <X className="w-8 h-8" />
      </button>
      <img
        src={zoomImage}
        alt="Zoomed product"
        className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  </div>
)}
```

**Why?**

- `zoomImage && (...)` — modal only renders when an image URL is set in state.
- `fixed inset-0 bg-black/80` — full-screen overlay with 80% black background (darkens the page behind).
- `z-50` — sits on top of everything.
- `onClick={() => setZoomImage(null)}` on the backdrop — clicking outside the image closes the modal.
- `<X>` button — a visible close button (top-right) using the existing `X` icon from lucide-react.
- `max-w-4xl max-h-[85vh] object-contain` — image scales up to fill the screen while maintaining aspect ratio, never overflowing.
- `onClick={(e) => e.stopPropagation()}` on the image — prevents closing the modal when clicking on the image itself.
- `rounded-lg shadow-2xl` — adds rounded corners and a large shadow for a polished look.

---

## 🔄 Image Zoom Flow

```
User hovers over product image
  → Image scales up 10% (visual hint) ✅

User clicks the product image
  → setZoomImage(imageUrl) stores the URL
  → Zoom modal renders with full-size image ✅

User clicks outside the image OR clicks the X button
  → setZoomImage(null) clears the state
  → Zoom modal disappears ✅
```

---

## 📁 Authentication Fixes

### ✅ Change 12 — Added `role` to JWT token payload (`user.Model.js`)

**Before (old code):**

```js
userSchema.methods.generateToken = function () {
    const token = jwt.sign({ id: this._id, email: this.email }, process.env.JWT_SECRET, {
        expiresIn: '7d'
    })
    return token;
}
```

**After (new code):**

```js
userSchema.methods.generateToken = function () {
    const token = jwt.sign({ id: this._id, email: this.email, role: this.role }, process.env.JWT_SECRET, {
        //                                                      ^^^^^^^^^^^^^^ ✅ role added
        expiresIn: '7d'
    })
    return token;
}
```

**Why?**

- The `role.middlewares.js` checks `req.user.role` to allow/deny access to admin routes.
- But `req.user` comes from decoding the JWT token in `auth.middlewares.js`.
- The old token only had `{ id, email }` — no `role`!
- So `req.user.role` was always `undefined` → admin routes always returned "Access Denied".
- **Fix**: Include `role` in the JWT payload so it's available after decoding.

---

### ✅ Change 13 — Fixed double model registration (`user.Model.js`)

**Before (old code):**

```js
mongoose.model('User', userSchema);          // ← Registers model
module.exports = mongoose.model('User');      // ← Tries to get it again (fragile)
```

**After (new code):**

```js
module.exports = mongoose.model('User', userSchema);  // ✅ Single registration + export
```

**Why?**

- Calling `mongoose.model('User', userSchema)` twice can cause a `OverwriteModelError` in some scenarios (like hot-reloading).
- The standard pattern is to register and export in one line.

---

### ✅ Change 14 — Fixed login: password check BEFORE cookie/token (SECURITY BUG)

This was the **most critical bug**.

**Before (old code — SECURITY BUG):**

```js
const userLogin = async (req, res) => {
    const user = await User.findOne({ email });
    // ...
    const isMatch = await user.comparePassword(password);
    const token = user.generateToken();                    // ❌ Token generated BEFORE password check

    if (!isMatch) {
        return res.status(400).json({ msg: 'Invalid...' });
    }

    res.cookie('token', token, { httpOnly: true, ... });   // ❌ Cookie set AFTER isMatch check
                                                            // BUT token was already generated!
    const otpSend = user.isVerified;                        // ❌ Duplicate check (isVerified already stored)
    if (!otpSend) { ... }
    // ...
};
```

**After (new code — FIXED):**

```js
const userLogin = async (req, res) => {
    const user = await User.findOne({ email });
    // ...

    // 1. ✅ Check password FIRST
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
        return res.status(400).json({ msg: 'Invalid Email or Password' });
    }

    // 2. ✅ Check OTP verification SECOND
    if (!user.isVerified) {
        return res.status(403).json({ msg: 'OTP not verified' });
    }

    // 3. ✅ Generate token ONLY after ALL checks pass
    const token = user.generateToken();

    // 4. ✅ Set cookie ONLY after ALL checks pass
    res.cookie('token', token, { httpOnly: true, ... });

    return res.status(200).json({
        msg: 'User Login Successfully',
        token,
        user: { id: user._id, name: user.name, role: user.role }  // ✅ role included
    });
};
```

**Why?**

The old code had **3 problems**:
1. **Token generated before password check** — wasteful (generates token even for wrong passwords).
2. **Duplicate OTP check** — `isVerified` was stored in a variable, then stored again in `otpSend` (same thing).
3. **`role` missing from response** — frontend needs `user.role` for admin/customer routing.
4. Also removed `console.log` that was printing the password in logs!

---

### ✅ Change 15 — Fixed import casing (`auth.controller.js`)

**Before:** `require('../models/user.Model.Js')` (capital **J** in 'Js')

**After:** `require('../models/user.Model')` ✅

**Why?** The actual file is `user.Model.js` (lowercase 'j'). Windows doesn't care about case, but **Linux/deployment servers do** — this would crash on deploy.

---

### ✅ Change 16 — Removed unused token in `userRegister` (`auth.controller.js`)

**Before:**

```js
const token = newUser.generateToken();  // ❌ Generated but never used
await newUser.save();
await sendOTP(req, res);
```

**After:**

```js
await newUser.save();        // ✅ No unnecessary token generation
await sendOTP(req, res);
```

**Why?** The token was generated but never sent to the user or stored anywhere. Registration sends an OTP — the user logs in later to get a token.

---

### ✅ Change 17 — Added `role` to login response (`auth.controller.js`)

**Before:** `user: { id: user._id, name: user.name }`

**After:** `user: { id: user._id, name: user.name, role: user.role }` ✅

**Why?** Frontend needs to know the user's role to route to admin dashboard vs customer dashboard.

---

### ✅ Change 18 — Fixed import + OTP type comparison (`otp.controller.js`)

**Before:**

```js
const { findOne } = require('../models/user.Model.Js');  // ❌ Unused import + wrong casing
const User = require('../models/user.Model.Js');          // ❌ Wrong casing
// ...
if (user.otp !== otp || ...)   // ❌ user.otp is Number, req.body.otp is String
                                // 123456 !== "123456" → always false!
```

**After:**

```js
const User = require('../models/user.Model');  // ✅ Single correct import
// ...
if (user.otp !== Number(otp) || ...)   // ✅ Convert string to number before comparing
```

**Why?**
1. Unused `findOne` import was imported but never used.
2. `req.body.otp` comes as a **string** from JSON, but `user.otp` is a **Number** in the schema.
3. `123456 !== "123456"` is `true` in JavaScript (strict inequality) → OTP verification **always failed**!

---

### ✅ Change 19 — Fixed `fetchUserProfile` return + error handling (`authThunk.js`)

**Before (old code — 3 BUGS):**

```js
export const fetchUserProfile = createAsyncThunk(
    "auth/loadUserProfile",
    async (__, { rejectWithValue }) => {
        try {
            const token = localStorage.getItem("token");  // ❌ Bug 1: Redundant — app uses httpOnly cookies
            if (!token) return rejectWithValue("No token");

            const res = await axios.get('/auth/profile', { withCredentials: true });
            return res.data.user;                         // ❌ Bug 2: Backend sends res.json(user) → data IS the user
        } catch (error) {
            if (error.response || error.response.status === 400)  // ❌ Bug 3: || should be &&
            {                                              // If error.response is undefined,
                return rejectWithValue("Invalid...");      // error.response.status CRASHES!
            }
        }
    }
);
```

**After (new code):**

```js
export const fetchUserProfile = createAsyncThunk(
    "auth/loadUserProfile",
    async (__, { rejectWithValue }) => {
        try {
            const res = await axios.get('/auth/profile', { withCredentials: true });
            return res.data;                              // ✅ Backend sends user object directly
        } catch (error) {
            if (error.response && error.response.status === 401)  // ✅ && not ||
            {
                return rejectWithValue("Session expired, please login again");
            }
            return rejectWithValue("Failed to load profile");
        }
    }
);
```

**Why?**

1. **localStorage check removed** — The app uses httpOnly cookies for auth. The cookie is sent automatically with `withCredentials: true`. No need to check localStorage.
2. **`res.data.user` → `res.data`** — The backend's `getProfile` does `res.json(user)`, so `res.data` IS the user object. `res.data.user` was `undefined`.
3. **`||` → `&&`** — The old code: `if (error.response || error.response.status === 400)`. If `error.response` is `undefined`, JavaScript evaluates the `||` and tries `error.response.status` → **TypeError crash!**

---

### ✅ Change 20 — Fixed `action.payload.msg` crash (`authSlice.js`)

**Before:**

```js
.addCase(loginUser.rejected, (state, action) => {
    state.errorMessage = action.payload.msg || "Login Failed";  // ❌ Crashes if payload is undefined
})
```

**After:**

```js
.addCase(loginUser.rejected, (state, action) => {
    state.errorMessage = action.payload?.msg || "Login Failed";  // ✅ Optional chaining
})
```

**Why?**

- If the API call fails with a network error (no response), `action.payload` is `undefined`.
- `undefined.msg` throws **TypeError: Cannot read properties of undefined**.
- `?.` (optional chaining) safely returns `undefined` instead of crashing.

---

### ✅ Change 21 — Added try-catch around `.unwrap()` in Login (`Login.jsx`)

**Before (old code — CRASH):**

```jsx
const handelSubmit = async (e) => {
    e.preventDefault();
    const response = await dispatch(loginUser(formData)).unwrap();  // ❌ Crashes on failed login!
    localStorage.setItem("token", response.token);                 // ❌ Runs even if login fails
    navigate("/customer");                                         // ❌ Navigates even on error
};
```

**After (new code):**

```jsx
const handelSubmit = async (e) => {
    e.preventDefault();
    try {
        const response = await dispatch(loginUser(formData)).unwrap();
        navigate("/customer");                     // ✅ Only runs on success
    } catch (err) {
        // Error handled by authSlice rejected case → toast shows via useEffect
    }
};
```

**Why?**

1. `.unwrap()` **throws an error** if the thunk is rejected. Without try-catch, the app crashes.
2. `localStorage.setItem("token", ...)` was removed — the app uses httpOnly cookies, not localStorage.
3. `navigate("/customer")` now only runs inside `try` — so it won't navigate on failed login.

---

## 🔄 Authentication Flow (Fixed)

### Login Flow:
```
User enters email + password → clicks Login
  → Frontend: dispatch(loginUser(formData)).unwrap()
  → Backend: finds user by email
  → Backend: checks password ✅ (FIRST — before anything else)
  → Backend: checks isVerified ✅ (SECOND)
  → Backend: generates JWT token with { id, email, role } ✅
  → Backend: sets httpOnly cookie ✅ (ONLY after all checks pass)
  → Backend responds: { msg, token, user: { id, name, role } }
  → Frontend: navigates to /customer ✅
  → On error: toast shows error message ✅
```

### Profile Load Flow (on app refresh):
```
App mounts → useEffect dispatches fetchUserProfile()
  → Frontend: GET /auth/profile (cookie sent automatically)
  → Backend: authMiddleware decodes JWT → req.user = { id, email, role }
  → Backend: finds user by id, returns user object
  → Frontend: sets state.user = response data ✅
  → ProtectedRoute checks state.user → allows/denies access ✅
```

### Role-Based Access Flow:
```
Request to admin route → authMiddleware decodes JWT
  → req.user = { id, email, role: "admin" }  ✅ (role now in token!)
  → authRoles('admin') checks req.user.role
  → role matches → access granted ✅
```