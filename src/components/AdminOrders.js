"use client";

import { useState, useEffect, useMemo } from "react";
import {
  ShoppingBag,
  Search,
  RefreshCw,
  Loader2,
  X,
  Eye,
  MapPin,
  Phone,
  Mail,
  FileText,
  CreditCard,
  ExternalLink,
  Calendar,
  Package,
  Copy,
  Check,
} from "lucide-react";
import { db } from "@/utils/firebase";
import {
  collection,
  getDocs,
  doc,
  updateDoc,
  query,
  orderBy,
} from "firebase/firestore";

const ORDER_STATUSES = [
  { value: "pending", label: "Pending" },
  { value: "paid", label: "Paid" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

const STATUS_STYLES = {
  pending: "bg-amber-100 text-amber-800 border-amber-300",
  paid: "bg-blue-100 text-blue-800 border-blue-300",
  completed: "bg-green-100 text-green-800 border-green-300",
  cancelled: "bg-red-100 text-red-800 border-red-300",
};

function formatDate(createdAt) {
  if (!createdAt) return "—";
  let date;
  if (typeof createdAt?.toDate === "function") {
    date = createdAt.toDate();
  } else if (createdAt?.seconds) {
    date = new Date(createdAt.seconds * 1000);
  } else {
    date = new Date(createdAt);
  }
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getTimestampMs(createdAt) {
  if (!createdAt) return 0;
  if (typeof createdAt?.toMillis === "function") return createdAt.toMillis();
  if (createdAt?.seconds) return createdAt.seconds * 1000;
  const parsed = new Date(createdAt).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatPrice(amount) {
  const num = Number(amount) || 0;
  return `Rs. ${num.toLocaleString("en-IN")}.00`;
}

export default function AdminOrders({ onSuccess, onError, onCountChange }) {
  const [orders, setOrders] = useState([]);
  const [paymentsByOrderId, setPaymentsByOrderId] = useState({});
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [copiedId, setCopiedId] = useState(false);

  const fetchOrders = async () => {
    try {
      setLoading(true);
      let orderItems = [];

      try {
        const q = query(collection(db, "orders"), orderBy("createdAt", "desc"));
        const snap = await getDocs(q);
        snap.forEach((docSnap) => {
          orderItems.push({ id: docSnap.id, ...docSnap.data() });
        });
      } catch (err) {
        console.warn("Orders orderBy query failed, falling back:", err);
        const snap = await getDocs(collection(db, "orders"));
        snap.forEach((docSnap) => {
          orderItems.push({ id: docSnap.id, ...docSnap.data() });
        });
        orderItems.sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      }

      setOrders(orderItems);
      if (onCountChange) onCountChange(orderItems.length);

      // Best-effort fetch of payments collection for receipt & payment method details
      try {
        const paymentsSnap = await getDocs(collection(db, "payments"));
        const map = {};
        paymentsSnap.forEach((docSnap) => {
          const data = docSnap.data();
          if (data.orderId) {
            map[data.orderId] = { id: docSnap.id, ...data };
          }
        });
        setPaymentsByOrderId(map);
      } catch (payErr) {
        console.warn("Could not load payments collection:", payErr);
      }
    } catch (err) {
      console.error("Error fetching orders:", err);
      if (onError) onError("Failed to load orders. " + (err.message || ""));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStatusChange = async (order, newStatus) => {
    const currentStatus = order.status || "pending";
    if (currentStatus === newStatus) return;

    try {
      setUpdatingId(order.id);
      const updatedAt = new Date().toISOString();
      await updateDoc(doc(db, "orders", order.id), {
        status: newStatus,
        updatedAt,
      });

      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id ? { ...o, status: newStatus, updatedAt } : o
        )
      );

      setSelectedOrder((prev) =>
        prev && prev.id === order.id
          ? { ...prev, status: newStatus, updatedAt }
          : prev
      );

      if (onSuccess) {
        onSuccess(
          `Order #${order.id.slice(0, 8)} status updated to "${newStatus}".`
        );
      }
    } catch (err) {
      console.error("Error updating order status:", err);
      if (onError) {
        onError("Failed to update order status. " + (err.message || ""));
      }
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCopyId = async (id) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const counts = useMemo(() => {
    const result = { all: orders.length, pending: 0, paid: 0, completed: 0, cancelled: 0 };
    for (const order of orders) {
      const s = (order.status || "pending").toLowerCase();
      if (s in result) result[s] += 1;
    }
    return result;
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return orders.filter((order) => {
      const status = (order.status || "pending").toLowerCase();
      if (statusFilter !== "all" && status !== statusFilter) {
        return false;
      }
      if (!q) return true;

      const customer = order.customer || {};
      const fullName = `${customer.firstName || ""} ${customer.lastName || ""}`.toLowerCase();
      return (
        order.id.toLowerCase().includes(q) ||
        fullName.includes(q) ||
        (customer.email || "").toLowerCase().includes(q) ||
        (customer.phone || "").toLowerCase().includes(q)
      );
    });
  }, [orders, statusFilter, searchTerm]);

  const selectedPayment = selectedOrder ? paymentsByOrderId[selectedOrder.id] : null;

  return (
    <div className="space-y-6">
      {/* Status Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { key: "all", label: "All Orders", count: counts.all },
          { key: "pending", label: "Pending", count: counts.pending },
          { key: "paid", label: "Paid", count: counts.paid },
          { key: "completed", label: "Completed", count: counts.completed },
          { key: "cancelled", label: "Cancelled", count: counts.cancelled },
        ].map((item) => {
          const active = statusFilter === item.key;
          return (
            <button
              key={item.key}
              onClick={() => setStatusFilter(item.key)}
              className={`rounded-2xl p-4 text-left border transition cursor-pointer ${
                active
                  ? "bg-hemp-800 text-cream border-hemp-800 shadow-sm"
                  : "bg-hemp-200 text-hemp-900 border-hemp-300/70 hover:bg-hemp-100/70"
              }`}
            >
              <p className={`text-[11px] font-bold uppercase tracking-wider ${active ? "text-hemp-200" : "text-hemp-600"}`}>
                {item.label}
              </p>
              <p className="mt-1 font-serif text-2xl font-bold">{item.count}</p>
            </button>
          );
        })}
      </div>

      {/* Orders Table Card */}
      <div className="bg-hemp-200 rounded-3xl border border-hemp-200 shadow-sm overflow-hidden">
        <div className="px-6 py-5 border-b border-hemp-300/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <h2 className="font-serif text-xl font-bold text-hemp-900 flex items-center gap-2">
            <ShoppingBag size={20} className="text-rust-600" /> Orders ({filteredOrders.length})
          </h2>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 sm:flex-initial">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-hemp-600" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search ID, name, phone..."
                className="w-full sm:w-60 rounded-full border border-hemp-300 bg-hemp-100/60 pl-9 pr-4 py-2 text-xs text-hemp-900 placeholder:text-hemp-500 focus:outline-none focus:ring-2 focus:ring-rust-500"
              />
            </div>

            <button
              onClick={fetchOrders}
              disabled={loading}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-hemp-100/80 border border-hemp-300 px-4 py-2 text-xs font-semibold text-hemp-900 hover:bg-hemp-800 hover:text-cream transition disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center text-hemp-700 flex justify-center items-center gap-2">
            <Loader2 className="animate-spin" size={20} /> Loading orders...
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <p className="text-hemp-800 font-medium">
              {orders.length === 0 ? "No orders placed yet." : "No orders match the current filter."}
            </p>
            {orders.length > 0 && (
              <button
                onClick={() => {
                  setStatusFilter("all");
                  setSearchTerm("");
                }}
                className="text-xs font-bold text-rust-600 hover:underline cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-hemp-800">
              <thead className="bg-hemp-100/50 text-xs uppercase font-bold text-hemp-700 tracking-wider">
                <tr>
                  <th className="py-3.5 px-6">Order</th>
                  <th className="py-3.5 px-6">Customer</th>
                  <th className="py-3.5 px-6">Items</th>
                  <th className="py-3.5 px-6">Total</th>
                  <th className="py-3.5 px-6">Status</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hemp-300/50">
                {filteredOrders.map((order) => {
                  const customer = order.customer || {};
                  const items = Array.isArray(order.items) ? order.items : [];
                  const totalQty = items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
                  const status = (order.status || "pending").toLowerCase();
                  const statusClass = STATUS_STYLES[status] || STATUS_STYLES.pending;
                  const isUpdating = updatingId === order.id;

                  return (
                    <tr
                      key={order.id}
                      onClick={() => setSelectedOrder(order)}
                      className="hover:bg-hemp-100/40 cursor-pointer transition"
                    >
                      <td className="py-4 px-6">
                        <p className="font-mono font-bold text-xs text-hemp-900">
                          #{order.id.slice(0, 8)}
                        </p>
                        <p className="text-[11px] text-hemp-600 mt-0.5 whitespace-nowrap">
                          {formatDate(order.createdAt)}
                        </p>
                      </td>
                      <td className="py-4 px-6">
                        <p className="font-serif font-bold text-hemp-900">
                          {customer.firstName} {customer.lastName}
                        </p>
                        <p className="text-xs text-hemp-600">{customer.phone || "—"}</p>
                      </td>
                      <td className="py-4 px-6">
                        <p className="font-medium text-hemp-900">
                          {totalQty} {totalQty === 1 ? "item" : "items"}
                        </p>
                        {items[0] && (
                          <p className="text-xs text-hemp-600 truncate max-w-[180px]">
                            {items[0].name}
                            {items.length > 1 ? ` +${items.length - 1} more` : ""}
                          </p>
                        )}
                      </td>
                      <td className="py-4 px-6 font-bold text-rust-600 font-sans whitespace-nowrap">
                        {formatPrice(order.total ?? order.subtotal)}
                      </td>
                      <td
                        className="py-4 px-6"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-2">
                          <select
                            value={status}
                            disabled={isUpdating}
                            onChange={(e) => handleStatusChange(order, e.target.value)}
                            aria-label={`Change status for order ${order.id}`}
                            className={`rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wide cursor-pointer focus:outline-none focus:ring-2 focus:ring-rust-500 disabled:opacity-60 ${statusClass}`}
                          >
                            {ORDER_STATUSES.map((opt) => (
                              <option key={opt.value} value={opt.value} className="bg-cream text-hemp-900">
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          {isUpdating && <Loader2 size={14} className="animate-spin text-hemp-700" />}
                        </div>
                      </td>
                      <td className="py-4 px-6 text-right">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedOrder(order);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1.5 px-3 py-1.5 rounded-full bg-hemp-100/80 border border-hemp-300 text-hemp-900 hover:bg-rust-500 hover:text-cream hover:border-rust-500 text-xs font-semibold transition"
                        >
                          <Eye size={14} /> View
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

      {/* Order Details Modal */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-hemp-900/60 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setSelectedOrder(null)}
        >
          <div
            className="relative w-full max-w-3xl rounded-3xl bg-hemp-200 border border-hemp-300 shadow-2xl p-6 sm:p-8 max-h-[90vh] overflow-y-auto my-8 space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setSelectedOrder(null)}
              className="absolute top-6 right-6 cursor-pointer text-hemp-700 hover:text-hemp-900 p-1 rounded-full hover:bg-hemp-300/60"
            >
              <X size={20} />
            </button>

            {/* Modal Header */}
            <div className="pr-8">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-serif text-2xl font-bold text-hemp-900">Order Details</h2>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                    STATUS_STYLES[(selectedOrder.status || "pending").toLowerCase()] ||
                    STATUS_STYLES.pending
                  }`}
                >
                  {selectedOrder.status || "pending"}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-hemp-700">
                <button
                  onClick={() => handleCopyId(selectedOrder.id)}
                  className="inline-flex items-center gap-1.5 font-mono font-semibold text-hemp-900 hover:text-rust-600 cursor-pointer"
                  title="Copy Order ID"
                >
                  ID: {selectedOrder.id}
                  {copiedId ? <Check size={13} className="text-green-700" /> : <Copy size={13} />}
                </button>
                <span className="inline-flex items-center gap-1">
                  <Calendar size={13} /> {formatDate(selectedOrder.createdAt)}
                </span>
              </div>
            </div>

            {/* Status Update Bar */}
            <div className="rounded-2xl bg-hemp-100/60 border border-hemp-300 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-hemp-800">
                  Update Order Status
                </p>
                <p className="text-[11px] text-hemp-600">
                  Changes are saved immediately to Firestore.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={(selectedOrder.status || "pending").toLowerCase()}
                  disabled={updatingId === selectedOrder.id}
                  onChange={(e) => handleStatusChange(selectedOrder, e.target.value)}
                  className={`rounded-full border px-4 py-2 text-xs font-bold uppercase tracking-wide cursor-pointer focus:outline-none focus:ring-2 focus:ring-rust-500 disabled:opacity-60 ${
                    STATUS_STYLES[(selectedOrder.status || "pending").toLowerCase()] ||
                    STATUS_STYLES.pending
                  }`}
                >
                  {ORDER_STATUSES.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-cream text-hemp-900">
                      {opt.label}
                    </option>
                  ))}
                </select>
                {updatingId === selectedOrder.id && (
                  <Loader2 size={16} className="animate-spin text-hemp-800" />
                )}
              </div>
            </div>

            {/* Customer & Payment Info */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-2xl bg-hemp-100/50 border border-hemp-300/70 p-4 space-y-2 text-sm">
                <h3 className="text-xs font-bold uppercase tracking-wider text-hemp-700 mb-2">
                  Customer & Shipping
                </h3>
                <p className="font-serif font-bold text-base text-hemp-900">
                  {selectedOrder.customer?.firstName} {selectedOrder.customer?.lastName}
                </p>
                {selectedOrder.customer?.companyName && (
                  <p className="text-xs text-hemp-700">{selectedOrder.customer.companyName}</p>
                )}
                <div className="space-y-1.5 pt-1 text-xs text-hemp-800">
                  <p className="flex items-start gap-2">
                    <MapPin size={14} className="text-rust-600 flex-shrink-0 mt-0.5" />
                    <span>
                      {selectedOrder.customer?.address}
                      {selectedOrder.customer?.apartment ? `, ${selectedOrder.customer.apartment}` : ""}
                      <br />
                      {selectedOrder.customer?.city}
                      {selectedOrder.customer?.district ? `, ${selectedOrder.customer.district}` : ""}
                      {selectedOrder.customer?.country ? `, ${selectedOrder.customer.country}` : ""}
                    </span>
                  </p>
                  <p className="flex items-center gap-2">
                    <Phone size={14} className="text-rust-600 flex-shrink-0" />
                    <span>{selectedOrder.customer?.phone || "—"}</span>
                  </p>
                  <p className="flex items-center gap-2">
                    <Mail size={14} className="text-rust-600 flex-shrink-0" />
                    <span>{selectedOrder.customer?.email || "—"}</span>
                  </p>
                </div>
                {selectedOrder.customer?.notes && (
                  <div className="pt-2 mt-2 border-t border-hemp-300/60 text-xs text-hemp-800 flex items-start gap-2">
                    <FileText size={14} className="text-rust-600 flex-shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold block">Order Notes:</span>
                      <span>{selectedOrder.customer.notes}</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-hemp-100/50 border border-hemp-300/70 p-4 space-y-2 text-sm">
                <h3 className="text-xs font-bold uppercase tracking-wider text-hemp-700 mb-2">
                  Payment Information
                </h3>
                {selectedPayment ? (
                  <div className="space-y-2 text-xs text-hemp-800">
                    <p className="flex items-center gap-2 font-semibold text-hemp-900">
                      <CreditCard size={15} className="text-rust-600" />
                      {selectedPayment.paymentMethod || "Unknown Method"}
                    </p>
                    <p>
                      Receipt:{" "}
                      <span className="font-medium">
                        {selectedPayment.receiptFileName || "Not uploaded"}
                      </span>
                    </p>
                    {selectedPayment.receiptUrl &&
                    selectedPayment.receiptUrl !== "no_receipt_attached" ? (
                      <a
                        href={selectedPayment.receiptUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 mt-1 rounded-full bg-hemp-800 text-cream px-3.5 py-1.5 text-xs font-semibold hover:bg-rust-600 transition"
                      >
                        View Receipt <ExternalLink size={12} />
                      </a>
                    ) : (
                      <p className="text-hemp-600 italic">No receipt file attached.</p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-hemp-600 italic">
                    No matching payment record found for this order.
                  </p>
                )}
              </div>
            </div>

            {/* Order Items */}
            <div className="rounded-2xl bg-hemp-100/50 border border-hemp-300/70 overflow-hidden">
              <div className="px-4 py-3 border-b border-hemp-300/60 flex items-center gap-2">
                <Package size={15} className="text-rust-600" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-hemp-800">
                  Ordered Items
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-hemp-800">
                  <thead className="bg-hemp-200/70 uppercase text-[11px] font-bold text-hemp-700">
                    <tr>
                      <th className="py-2.5 px-4">Product</th>
                      <th className="py-2.5 px-4 text-center">Qty</th>
                      <th className="py-2.5 px-4 text-right">Price</th>
                      <th className="py-2.5 px-4 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hemp-300/50">
                    {(selectedOrder.items || []).map((item, idx) => (
                      <tr key={item.productId || idx}>
                        <td className="py-2.5 px-4 font-medium text-hemp-900">
                          {item.name}
                        </td>
                        <td className="py-2.5 px-4 text-center">{item.quantity}</td>
                        <td className="py-2.5 px-4 text-right">{formatPrice(item.price)}</td>
                        <td className="py-2.5 px-4 text-right font-bold text-hemp-900">
                          {formatPrice(item.itemTotal ?? item.price * item.quantity)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 border-t border-hemp-300/60 space-y-1 text-xs text-hemp-800">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-semibold">{formatPrice(selectedOrder.subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Shipping</span>
                  <span className="font-semibold">
                    {selectedOrder.shipping ? formatPrice(selectedOrder.shipping) : "Free"}
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t border-hemp-300/50 text-sm font-bold text-hemp-900">
                  <span>Total</span>
                  <span className="text-rust-600">
                    {formatPrice(selectedOrder.total ?? selectedOrder.subtotal)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => setSelectedOrder(null)}
                className="rounded-full bg-hemp-800 px-6 py-2.5 text-sm font-semibold text-cream hover:bg-rust-600 cursor-pointer transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
