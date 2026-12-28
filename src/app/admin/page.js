"use client";

import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import {
  Plus,
  Pencil,
  Trash2,
  Upload,
  X,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  ShieldCheck,
  Package,
  ShoppingBag,
  Loader2,
  CheckCircle,
  AlertCircle,
  LogOut,
  LogIn,
} from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import AdminOrders from "@/components/AdminOrders";
import { useAuth } from "@/context/AuthContext";
import { db, storage } from "@/utils/firebase";
import {
  collection,
  getDocs,
  doc,
  setDoc,
  deleteDoc,
  query,
  orderBy,
  writeBatch,
} from "firebase/firestore";
import { ref, uploadBytes, getDownloadURL, deleteObject } from "firebase/storage";
import {
  compareByPosition,
  getCategoryProductsSorted,
  getNextPositionForCategory,
  buildReindexedPositions,
  buildCompactedPositions,
  hasValidPosition,
} from "@/utils/productSort";

const DEFAULT_CATEGORIES = [
  "Backpacks",
  "Hip Packs",
  "Side Bags",
  "Tote Bags",
  "Accessories",
];

export default function AdminPage() {
  const { user, isAdmin, loading: authLoading, loginWithGoogle, logout } = useAuth();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState("products");
  const [ordersCount, setOrdersCount] = useState(null);
  const [products, setProducts] = useState([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [saving, setSaving] = useState(false);
  const [reorderingId, setReorderingId] = useState(null);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Form State
  const [formData, setFormData] = useState({
    name: "",
    price: "",
    category: "Backpacks",
    position: "",
    color: "",
    fabric: "",
    dimensions: "",
    volume: "",
    description: "",
    features: "",
  });

  // Images state for up to 3 images
  // Array of items: { type: 'existing' | 'new', url?: string, file?: File }
  const [imagesState, setImagesState] = useState([]);

  // Fetch Firestore products
  const fetchProducts = async () => {
    try {
      setLoadingProducts(true);
      const q = query(collection(db, "products"), orderBy("createdAt", "desc"));
      const querySnapshot = await getDocs(q);
      const items = [];
      querySnapshot.forEach((docSnap) => {
        items.push({ id: docSnap.id, ...docSnap.data() });
      });
      setProducts(items);
    } catch (err) {
      console.error("Error fetching products:", err);
      // Fallback if index isn't created yet for orderBy
      try {
        const querySnapshot = await getDocs(collection(db, "products"));
        const items = [];
        querySnapshot.forEach((docSnap) => {
          items.push({ id: docSnap.id, ...docSnap.data() });
        });
        setProducts(items);
      } catch (e) {
        console.error("Fallback fetch failed:", e);
      }
    } finally {
      setLoadingProducts(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      fetchProducts();
    }
  }, [isAdmin]);

  // All categories present in products + default options
  const availableCategories = useMemo(() => {
    const set = new Set();
    products.forEach((p) => {
      if (p.category && typeof p.category === "string" && p.category.trim()) {
        set.add(p.category.trim());
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  // Map of product id -> 1-based display index inside its category
  const categoryOrderMap = useMemo(() => {
    const map = {};
    availableCategories.forEach((cat) => {
      const sorted = getCategoryProductsSorted(products, cat);
      sorted.forEach((p, idx) => {
        map[p.id] = { index: idx + 1, total: sorted.length };
      });
    });
    return map;
  }, [products, availableCategories]);

  // Products displayed in the table: sorted by category, then carousel position
  const displayedProducts = useMemo(() => {
    const filtered =
      categoryFilter === "all"
        ? products
        : products.filter(
            (p) => (p.category || "").trim().toLowerCase() === categoryFilter.toLowerCase()
          );

    return [...filtered].sort((a, b) => {
      const catCompare = (a.category || "").localeCompare(b.category || "", undefined, {
        sensitivity: "base",
      });
      if (catCompare !== 0) return catCompare;
      return compareByPosition(a, b);
    });
  }, [products, categoryFilter]);

  const handleOpenAdd = () => {
    const defaultCategory = categoryFilter !== "all" ? categoryFilter : "Backpacks";
    const nextPos = getNextPositionForCategory(products, defaultCategory);
    setEditingProduct(null);
    setFormData({
      name: "",
      price: "",
      category: defaultCategory,
      position: String(nextPos),
      color: "Moss Green / Beige",
      fabric: "100% Wild Hemp & Heavy Cotton Canvas",
      dimensions: '17.25"(H) x 12"(W) x 6"(D)',
      volume: "21 L",
      description: "",
      features: "",
    });
    setImagesState([]);
    setErrorMsg("");
    setSuccessMsg("");
    setIsFormOpen(true);
  };

  const handleOpenEdit = (product) => {
    const cat = product.category || "Backpacks";
    const orderInfo = categoryOrderMap[product.id];
    const currentPos = hasValidPosition(product)
      ? product.position
      : orderInfo?.index || getNextPositionForCategory(products, cat);

    setEditingProduct(product);
    setFormData({
      name: product.name || "",
      price: product.price ? String(product.price) : "",
      category: cat,
      position: String(currentPos),
      color: product.color || "",
      fabric: product.fabric || "",
      dimensions: product.dimensions || "",
      volume: product.volume || "",
      description: product.description || "",
      features: Array.isArray(product.features) ? product.features.join("\n") : "",
    });

    const existingImages = (product.images || []).map((url) => ({
      type: "existing",
      url,
    }));
    setImagesState(existingImages);
    setErrorMsg("");
    setSuccessMsg("");
    setIsFormOpen(true);
  };

  const handleMovePosition = async (product, direction) => {
    const category = product.category || "";
    const sorted = getCategoryProductsSorted(products, category);
    const currentIndex = sorted.findIndex((p) => p.id === product.id);
    if (currentIndex === -1) return;

    const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= sorted.length) return;

    // Build new order for this category
    const reordered = [...sorted];
    const [moved] = reordered.splice(currentIndex, 1);
    reordered.splice(targetIndex, 0, moved);

    const updates = reordered.map((p, idx) => ({
      id: p.id,
      position: idx + 1,
    }));

    const positionById = Object.fromEntries(updates.map((u) => [u.id, u.position]));

    try {
      setReorderingId(product.id);
      setErrorMsg("");

      // Optimistic local state update
      setProducts((prev) =>
        prev.map((p) =>
          positionById[p.id] !== undefined ? { ...p, position: positionById[p.id] } : p
        )
      );

      const batch = writeBatch(db);
      updates.forEach(({ id, position }) => {
        batch.update(doc(db, "products", id), {
          position,
          updatedAt: new Date().toISOString(),
        });
      });
      await batch.commit();

      setSuccessMsg(
        `Moved "${product.name}" to position #${targetIndex + 1} in ${category}.`
      );
    } catch (err) {
      console.error("Error reordering product:", err);
      setErrorMsg("Failed to reorder product. " + (err.message || ""));
      await fetchProducts();
    } finally {
      setReorderingId(null);
    }
  };

  const handleImageSelect = (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    const availableSlots = 3 - imagesState.length;
    if (availableSlots <= 0) {
      setErrorMsg("Maximum 3 images per product allowed.");
      return;
    }

    const newFilesToAdd = files.slice(0, availableSlots).map((file) => ({
      type: "new",
      file,
      previewUrl: URL.createObjectURL(file),
    }));

    setImagesState((prev) => [...prev, ...newFilesToAdd]);
    setErrorMsg("");
  };

  const handleRemoveImage = (index) => {
    setImagesState((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveProduct = async (e) => {
    e.preventDefault();
    if (!formData.name.trim() || !formData.price) {
      setErrorMsg("Product Name and Price are required.");
      return;
    }

    if (imagesState.length === 0) {
      setErrorMsg("Please upload at least 1 image for the product.");
      return;
    }

    try {
      setSaving(true);
      setErrorMsg("");

      const productId = editingProduct ? editingProduct.id : `prod_${Date.now()}`;
      const slug = formData.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const numericPrice = parseFloat(formData.price) || 0;
      const formattedPrice = `Rs. ${numericPrice.toLocaleString("en-IN")}.00`;
      const featuresList = formData.features
        .split("\n")
        .map((f) => f.trim())
        .filter((f) => f.length > 0);

      // Upload any new images to Firebase Storage
      const uploadedImageUrls = [];
      for (let i = 0; i < imagesState.length; i++) {
        const item = imagesState[i];
        if (item.type === "existing") {
          uploadedImageUrls.push(item.url);
        } else if (item.type === "new" && item.file) {
          const timestamp = Date.now();
          const cleanFileName = item.file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
          const storageRef = ref(storage, `products/${productId}/${timestamp}_${cleanFileName}`);
          const snapshot = await uploadBytes(storageRef, item.file);
          const downloadUrl = await getDownloadURL(snapshot.ref);
          uploadedImageUrls.push(downloadUrl);
        }
      }

      const parsedPosition = parseInt(formData.position, 10);
      const targetUpdates = buildReindexedPositions(
        products,
        formData.category,
        productId,
        parsedPosition
      );
      const assignedPosition =
        targetUpdates.find((u) => u.id === productId)?.position || 1;

      const nowIso = new Date().toISOString();
      const productDocData = {
        id: productId,
        slug,
        name: formData.name.trim(),
        price: numericPrice,
        formattedPrice,
        category: formData.category,
        position: assignedPosition,
        color: formData.color.trim(),
        fabric: formData.fabric.trim(),
        dimensions: formData.dimensions.trim(),
        volume: formData.volume.trim(),
        description: formData.description.trim(),
        features: featuresList,
        images: uploadedImageUrls,
        updatedAt: nowIso,
      };

      if (!editingProduct) {
        productDocData.createdAt = nowIso;
      }

      const batch = writeBatch(db);
      const docRef = doc(db, "products", productId);
      batch.set(docRef, productDocData, { merge: true });

      // Normalize positions for all other items in the target category
      targetUpdates.forEach(({ id, position }) => {
        if (id !== productId) {
          batch.update(doc(db, "products", id), { position, updatedAt: nowIso });
        }
      });

      // If category changed while editing, compact the old category too
      if (
        editingProduct &&
        (editingProduct.category || "").trim().toLowerCase() !==
          formData.category.trim().toLowerCase()
      ) {
        const oldCategoryUpdates = buildCompactedPositions(
          products,
          editingProduct.category,
          productId
        );
        oldCategoryUpdates.forEach(({ id, position }) => {
          batch.update(doc(db, "products", id), { position, updatedAt: nowIso });
        });
      }

      await batch.commit();

      setSuccessMsg(
        editingProduct
          ? `Product updated at position #${assignedPosition} in ${formData.category}!`
          : `Product added at position #${assignedPosition} in ${formData.category}!`
      );
      setIsFormOpen(false);
      await fetchProducts();
    } catch (err) {
      console.error("Error saving product:", err);
      setErrorMsg("Failed to save product. " + (err.message || ""));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async (product) => {
    if (!window.confirm(`Are you sure you want to delete "${product.name}"? This action cannot be undone.`)) {
      return;
    }

    try {
      setLoadingProducts(true);
      const batch = writeBatch(db);
      // Delete document from Firestore
      batch.delete(doc(db, "products", product.id));

      // Compact positions for remaining products in this category
      const compacted = buildCompactedPositions(
        products,
        product.category,
        product.id
      );
      const nowIso = new Date().toISOString();
      compacted.forEach(({ id, position }) => {
        batch.update(doc(db, "products", id), { position, updatedAt: nowIso });
      });
      await batch.commit();

      // Attempt to clean up images from Storage if they originate from Firebase Storage
      if (Array.isArray(product.images)) {
        for (const imgUrl of product.images) {
          if (imgUrl.includes("firebasestorage.googleapis.com")) {
            try {
              const storageRef = ref(storage, imgUrl);
              await deleteObject(storageRef);
            } catch (storageErr) {
              console.warn("Storage deletion warning:", storageErr);
            }
          }
        }
      }

      setSuccessMsg(`"${product.name}" deleted.`);
      await fetchProducts();
    } catch (err) {
      console.error("Error deleting product:", err);
      alert("Failed to delete product: " + err.message);
    } finally {
      setLoadingProducts(false);
    }
  };

  // ── State 1: Auth is still resolving ──────────────────────────────────────
  if (authLoading) {
    return (
      <main className="min-h-screen bg-hemp-900 flex flex-col items-center justify-center gap-4">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-hemp-800 border border-hemp-700">
          <ShieldCheck size={32} className="text-rust-400" />
        </div>
        <div className="flex items-center gap-3 text-hemp-300 font-medium">
          <Loader2 className="animate-spin" size={20} /> Verifying access...
        </div>
      </main>
    );
  }

  // ── State 2: Not logged in → Show standalone Admin Login card ─────────────
  if (!user) {
    return (
      <main className="min-h-screen bg-hemp-900 flex items-center justify-center px-6">
        <div className="w-full max-w-sm">
          {/* Logo / Branding */}
          <div className="text-center mb-8">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-rust-600 shadow-lg mb-4">
              <ShieldCheck size={32} className="text-cream" />
            </div>
            <h1 className="font-serif text-2xl font-bold text-cream">Admin Portal</h1>
            <p className="text-cream text-sm mt-1">Bhangro Product & Order Management</p>
          </div>

          {/* Login Card */}
          <div className="rounded-3xl bg-hemp-200 border border-hemp-700 p-8 shadow-2xl space-y-6">
            <div className="space-y-1 text-center">
              <p className="font-semibold text-hemp-900">Authorized Access Only</p>
              <p className="text-xs text-hemp-900 leading-relaxed">
                This portal is restricted to verified Bhangro administrators.<br />
                Sign in with your authorized Google account.
              </p>
            </div>

            <button
              onClick={loginWithGoogle}
              className="w-full flex cursor-pointer items-center justify-center gap-3 rounded-2xl bg-hemp-800 text-cream px-5 py-3 text-sm font-semibold hover:bg-hemp-900 active:scale-95 transition-all shadow-sm"
            >
              {/* Google G icon */}
              <svg width="18" height="18" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
              Sign in with Google
            </button>

            <p className="text-center text-[11px] text-hemp-700">
              Only accounts granted admin privileges can access this portal.
            </p>
          </div>

          <div className="text-center mt-6">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-sm text-cream hover:text-hemp-200 transition-colors"
            >
              <ArrowLeft size={14} /> Back to Store
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // ── State 3: Logged in but NOT an admin → Access Denied + auto sign-out ───
  if (!isAdmin) {
    return <AccessDeniedScreen user={user} logout={logout} />;
  }

  return (
    <>
      <Navbar />
      <main className="min-h-screen bg-hemp-300 py-12">
        <div className="mx-auto max-w-6xl px-6">
          {/* Header Banner */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-hemp-200 rounded-3xl p-6 sm:p-8 border border-hemp-200 shadow-sm mb-8">
            <div>
              <div className="flex items-center gap-2 text-rust-600 font-semibold text-xs uppercase tracking-wider">
                <ShieldCheck size={16} /> Admin Portal
              </div>
              <h1 className="mt-1 font-serif text-3xl font-bold text-hemp-900">
                {activeTab === "products" ? "Product Management" : "Order Management"}
              </h1>
              <p className="mt-1 text-sm text-hemp-700">
                {activeTab === "products"
                  ? "Create, update, and manage products stored in your Firebase collection."
                  : "Review customer orders and update their fulfillment status."}
              </p>
            </div>
            {activeTab === "products" && (
              <button
                onClick={handleOpenAdd}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-rust-500 px-6 py-3 text-sm font-semibold text-cream hover:bg-rust-600 shadow-md transition"
              >
                <Plus size={18} /> Add New Product
              </button>
            )}
          </div>

          {/* Section Tabs */}
          <div className="mb-6 inline-flex rounded-full bg-hemp-200 p-1.5 border border-hemp-300/70 shadow-sm">
            <button
              onClick={() => {
                setActiveTab("products");
                setErrorMsg("");
                setSuccessMsg("");
              }}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold transition ${
                activeTab === "products"
                  ? "bg-hemp-800 text-cream shadow-sm"
                  : "text-hemp-800 hover:bg-hemp-100/70"
              }`}
            >
              <Package size={16} /> Products ({products.length})
            </button>
            <button
              onClick={() => {
                setActiveTab("orders");
                setErrorMsg("");
                setSuccessMsg("");
              }}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold transition ${
                activeTab === "orders"
                  ? "bg-hemp-800 text-cream shadow-sm"
                  : "text-hemp-800 hover:bg-hemp-100/70"
              }`}
            >
              <ShoppingBag size={16} /> Orders{ordersCount !== null ? ` (${ordersCount})` : ""}
            </button>
          </div>

          {/* Feedback Alerts */}
          {successMsg && (
            <div className="mb-6 flex items-center justify-between rounded-2xl bg-green-50 border border-green-200 p-4 text-sm font-medium text-green-800">
              <div className="flex items-center gap-2">
                <CheckCircle size={18} className="text-green-600" />
                <span>{successMsg}</span>
              </div>
              <button onClick={() => setSuccessMsg("")} className="text-green-600 hover:text-green-800">
                <X size={16} />
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="mb-6 flex items-center justify-between rounded-2xl bg-red-50 border border-red-200 p-4 text-sm font-medium text-red-800">
              <div className="flex items-center gap-2">
                <AlertCircle size={18} className="text-red-600" />
                <span>{errorMsg}</span>
              </div>
              <button onClick={() => setErrorMsg("")} className="text-red-600 hover:text-red-800">
                <X size={16} />
              </button>
            </div>
          )}

          {/* Active Tab Content */}
          {activeTab === "orders" ? (
            <AdminOrders
              onSuccess={(msg) => {
                setErrorMsg("");
                setSuccessMsg(msg);
              }}
              onError={(msg) => {
                setSuccessMsg("");
                setErrorMsg(msg);
              }}
              onCountChange={setOrdersCount}
            />
          ) : (
          <div className="bg-hemp-200 rounded-3xl border border-hemp-200 shadow-sm overflow-hidden">
            <div className="px-6 py-5 border-b border-hemp-300/60 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-serif text-xl font-bold text-hemp-900 flex items-center gap-2">
                  <Package size={20} className="text-rust-600" /> Catalog Products ({displayedProducts.length})
                </h2>
                <p className="text-xs text-hemp-700 mt-0.5">
                  Use the arrows to reorder items within each category carousel.
                </p>
              </div>

              {/* Category Filter Pills for managing sequence per carousel */}
              {availableCategories.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter("all")}
                    className={`cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      categoryFilter === "all"
                        ? "bg-hemp-800 text-cream shadow-sm"
                        : "bg-hemp-100/70 text-hemp-800 hover:bg-hemp-300"
                    }`}
                  >
                    All ({products.length})
                  </button>
                  {availableCategories.map((cat) => {
                    const count = products.filter(
                      (p) => (p.category || "").trim().toLowerCase() === cat.toLowerCase()
                    ).length;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategoryFilter(cat)}
                        className={`cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                          categoryFilter === cat
                            ? "bg-hemp-800 text-cream shadow-sm"
                            : "bg-hemp-100/70 text-hemp-800 hover:bg-hemp-300"
                        }`}
                      >
                        {cat} ({count})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {loadingProducts ? (
              <div className="p-12 text-center text-hemp-700 flex justify-center items-center gap-2">
                <Loader2 className="animate-spin" size={20} /> Loading catalog items...
              </div>
            ) : displayedProducts.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <p className="text-hemp-700 font-medium">
                  {categoryFilter === "all"
                    ? "No products added yet."
                    : `No products in ${categoryFilter} yet.`}
                </p>
                <button
                  onClick={handleOpenAdd}
                  className="inline-flex cursor-pointer items-center gap-2 text-sm font-bold text-rust-600 hover:underline"
                >
                  <Plus size={16} /> Add your first product
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-hemp-800">
                  <thead className="bg-hemp-100/50 text-xs uppercase font-bold text-hemp-700 tracking-wider">
                    <tr>
                      <th className="py-3.5 px-6">Position</th>
                      <th className="py-3.5 px-6">Product</th>
                      <th className="py-3.5 px-6">Category</th>
                      <th className="py-3.5 px-6">Price</th>
                      <th className="py-3.5 px-6">Images</th>
                      <th className="py-3.5 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hemp-200">
                    {displayedProducts.map((prod) => {
                      const mainImage = prod.images?.[0] || null;
                      const orderInfo = categoryOrderMap[prod.id] || { index: 1, total: 1 };
                      const isFirst = orderInfo.index <= 1;
                      const isLast = orderInfo.index >= orderInfo.total;
                      const isReordering = reorderingId === prod.id;
                      return (
                        <tr onClick={() => handleOpenEdit(prod)} key={prod.id} className="hover:bg-hemp-200/50 cursor-pointer transition">
                          <td className="py-4 px-6" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center gap-2">
                              <span className="inline-flex h-7 min-w-8 items-center justify-center rounded-full bg-hemp-100/80 border border-hemp-300 px-2 text-xs font-bold text-hemp-900">
                                #{orderInfo.index}
                              </span>
                              <div className="flex flex-col gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleMovePosition(prod, "up")}
                                  disabled={isFirst || isReordering}
                                  aria-label={`Move ${prod.name} up in ${prod.category}`}
                                  title={`Move earlier in ${prod.category}`}
                                  className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-hemp-100/70 text-hemp-800 hover:bg-rust-500 hover:text-cream disabled:opacity-30 disabled:cursor-not-allowed transition"
                                >
                                  <ArrowUp size={12} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMovePosition(prod, "down")}
                                  disabled={isLast || isReordering}
                                  aria-label={`Move ${prod.name} down in ${prod.category}`}
                                  title={`Move later in ${prod.category}`}
                                  className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-hemp-100/70 text-hemp-800 hover:bg-rust-500 hover:text-cream disabled:opacity-30 disabled:cursor-not-allowed transition"
                                >
                                  <ArrowDown size={12} />
                                </button>
                              </div>
                            </div>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-4">
                              <div className="relative h-14 w-14 flex-shrink-0 rounded-xl bg-hemp-100/50 overflow-hidden border border-hemp-200">
                                {mainImage ? (
                                  <Image
                                    src={mainImage}
                                    alt={prod.name}
                                    fill
                                    className="object-contain p-1"
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center text-xs text-hemp-500">
                                    No img
                                  </div>
                                )}
                              </div>
                              <div>
                                <h3 className="font-serif font-bold text-hemp-900 text-base">
                                  {prod.name}
                                </h3>
                                <p className="text-xs text-hemp-600">ID: {prod.id}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-4 px-6 font-medium">
                            <span className="px-2.5 py-1 rounded-full bg-hemp-200 text-hemp-900 text-xs">
                              {prod.category || "General"}
                            </span>
                          </td>
                          <td className="py-4 px-6 font-bold text-rust-600 font-sans">
                            {prod.formattedPrice || `Rs. ${prod.price}`}
                          </td>
                          <td className="py-4 px-6">
                            <span className="text-xs text-hemp-700">
                              {prod.images?.length || 0} / 3 images
                            </span>
                          </td>
                          <td className="py-4 px-6 text-right space-x-2">
                            <button
                              onClick={(e) => { e.stopPropagation(); handleOpenEdit(prod); }}
                              className="inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 rounded-full bg-hemp-200 text-hemp-900 hover:bg-rust-500 hover:text-cream text-xs font-semibold transition"
                            >
                              <Pencil size={14} /> Edit
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); handleDeleteProduct(prod); }}
                              className="inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 rounded-full bg-red-100 text-red-700 hover:bg-red-600 hover:text-cream text-xs font-semibold transition"
                            >
                              <Trash2 size={14} /> Delete
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          )}
        </div>
      </main>

      {/* Add / Edit Modal Overlay */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-hemp-900/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="relative w-full max-w-3xl rounded-3xl bg-hemp-200 border border-hemp-200 shadow-2xl p-6 sm:p-8 max-h-[90vh] overflow-y-auto my-8">
            <button
              onClick={() => setIsFormOpen(false)}
              className="absolute top-6 right-6 cursor-pointer text-hemp-700 hover:text-hemp-900 p-1 rounded-full hover:bg-hemp-200"
            >
              <X size={20} />
            </button>

            <h2 className="font-serif text-2xl font-bold text-hemp-900 mb-6">
              {editingProduct ? "Edit Product" : "Add New Product"}
            </h2>

            <form onSubmit={handleSaveProduct} className="space-y-6">
              {/* Form Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Product Name */}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                    Product Name *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Boulder Sack"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                  />
                </div>

                {/* Price (Numeric) */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                    Price (NPR) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    placeholder="2750"
                    value={formData.price}
                    onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                    className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                  />
                </div>

                {/* Category */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                    Category
                  </label>
                  <select
                    value={formData.category}
                    onChange={(e) => {
                      const nextCategory = e.target.value;
                      const suggestedPos = String(
                        getNextPositionForCategory(
                          products.filter((p) => p.id !== editingProduct?.id),
                          nextCategory
                        )
                      );
                      setFormData({
                        ...formData,
                        category: nextCategory,
                        position:
                          editingProduct && editingProduct.category === nextCategory
                            ? formData.position
                            : suggestedPos,
                      });
                    }}
                    className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                  >
                    {DEFAULT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Carousel Position */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                    Carousel Position
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    placeholder="1"
                    value={formData.position}
                    onChange={(e) => setFormData({ ...formData, position: e.target.value })}
                    className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                  />
                  <p className="mt-1 text-[11px] text-hemp-700">
                    1 = first in {formData.category} carousel (
                    {
                      products.filter(
                        (p) =>
                          (p.category || "").trim().toLowerCase() ===
                          formData.category.trim().toLowerCase()
                      ).length
                    }{" "}
                    items currently). Other items shift automatically.
                  </p>
                </div>

                {/* Color */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                    Color / Style
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Moss Green / Beige"
                    value={formData.color}
                    onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                    className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                  />
                </div>

                {/* Fabric */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                    Fabric
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 100% Wild Hemp"
                    value={formData.fabric}
                    onChange={(e) => setFormData({ ...formData, fabric: e.target.value })}
                    className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                  />
                </div>

                {/* Dimensions */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                    Dimensions
                  </label>
                  <input
                    type="text"
                    placeholder='e.g. 17.25"(H) x 12"(W) x 6"(D)'
                    value={formData.dimensions}
                    onChange={(e) => setFormData({ ...formData, dimensions: e.target.value })}
                    className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                  />
                </div>

                {/* Volume */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                    Volume
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 21 L"
                    value={formData.volume}
                    onChange={(e) => setFormData({ ...formData, volume: e.target.value })}
                    className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                  />
                </div>
              </div>

              {/* Description */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  placeholder="Enter detailed description of the hemp product..."
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                />
              </div>

              {/* Features List */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                  Features (One feature per line)
                </label>
                <textarea
                  rows={4}
                  placeholder={"Padded laptop compartment\nDrawstring closure\nAir mesh shoulder padding"}
                  value={formData.features}
                  onChange={(e) => setFormData({ ...formData, features: e.target.value })}
                  className="w-full rounded-xl border border-hemp-300 bg-hemp-200 px-4 py-2.5 text-sm text-hemp-900 focus:outline-none focus:ring-2 focus:ring-rust-500"
                />
              </div>

              {/* Image Upload Section (Max 3) */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-hemp-800 mb-1">
                  Product Images (Max 3) *
                </label>
                <p className="text-xs text-hemp-600 mb-3">
                  Upload images to Firebase Storage. Up to 3 images allowed per product.
                </p>

                {/* Images Preview Row */}
                <div className="flex flex-wrap gap-4 mb-3">
                  {imagesState.map((img, idx) => {
                    const src = img.type === "existing" ? img.url : img.previewUrl;
                    return (
                      <div
                        key={idx}
                        className="relative w-24 h-24 rounded-2xl bg-hemp-100/50 border border-hemp-300 overflow-hidden shadow-sm flex items-center justify-center group"
                      >
                        <Image
                          src={src}
                          alt={`Upload preview ${idx + 1}`}
                          fill
                          className="object-contain p-1"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveImage(idx)}
                          className="absolute cursor-pointer top-1 right-1 bg-red-800 text-cream p-1 rounded-full opacity-90 hover:opacity-100 shadow"
                          title="Remove image"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    );
                  })}

                  {imagesState.length < 3 && (
                    <label className="w-24 h-24 rounded-2xl border-2 border-dashed border-hemp-400 bg-hemp-100/50 hover:bg-hemp-100 flex flex-col items-center justify-center text-hemp-700 cursor-pointer transition">
                      <Upload size={20} className="mb-1 text-rust-600" />
                      <span className="text-[10px] font-bold uppercase">Upload</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={handleImageSelect}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-hemp-200">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="rounded-full px-6 py-2.5 text-sm font-semibold cursor-pointer text-hemp-700 hover:bg-hemp-300 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-hemp-800 px-7 py-2.5 text-sm font-semibold text-cream hover:bg-rust-600 disabled:opacity-50 transition"
                >
                  {saving && <Loader2 className="animate-spin" size={16} />}
                  {saving ? "Saving Product..." : editingProduct ? "Update Product" : "Save Product"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <Footer />
    </>
  );
}

// ── Access Denied screen (non-admin Google account) ───────────────────────────
function AccessDeniedScreen({ user, logout }) {
  const [countdown, setCountdown] = useState(100);

  // Auto sign-out after countdown
  useEffect(() => {
    if (countdown <= 0) {
      logout();
      return;
    }
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [countdown, logout]);

  return (
    <main className="min-h-screen bg-hemp-900 flex items-center justify-center px-6">
      <div className="w-full max-w-sm text-center space-y-6">
        {/* Icon */}
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-red-900/40 border-2 border-red-500/40">
          <AlertCircle size={40} className="text-red-400" />
        </div>

        {/* Heading */}
        <div className="space-y-1">
          <h1 className="font-serif text-2xl font-bold text-cream">Access Denied</h1>
          <p className="text-cream text-sm">This account is not authorized</p>
        </div>

        {/* Account info */}
        <div className="rounded-2xl bg-hemp-200 border border-hemp-700 px-5 py-4 text-sm text-left space-y-1">
          <p className="text-hemp-900 text-xs uppercase tracking-wider font-semibold">Signed in as</p>
          <p className="text-hemp-900 font-medium truncate">{user.displayName || "Unknown"}</p>
          <p className="text-hemp-800 text-xs truncate">{user.email}</p>
          <p className="text-red-800 text-xs mt-2 pt-2 border-t border-hemp-700">
            *This email does not have administrator privileges.
          </p>
        </div>

        {/* Auto sign-out notice */}
        <p className="text-cream text-xs">
          Signing out automatically in{" "}
          <span className="text-red-600 font-bold">{countdown}s</span>…
        </p>

        {/* Actions */}
        <div className="flex flex-col gap-3">
          <button
            onClick={logout}
            className="w-full cursor-pointer flex items-center justify-center gap-2 rounded-2xl bg-red-800 text-cream px-5 py-3 text-sm font-semibold hover:bg-red-700 active:scale-95 transition-all"
          >
            <LogOut size={16} /> Sign Out Now
          </button>
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-1.5 text-sm text-cream hover:text-hemp-200 transition-colors"
          >
            <ArrowLeft size={14} /> Back to Store
          </Link>
        </div>
      </div>
    </main>
  );
}
