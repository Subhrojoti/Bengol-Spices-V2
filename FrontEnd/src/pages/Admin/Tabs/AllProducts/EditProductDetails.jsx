import ProductCategoryPicker from "../../../../components/common/ProductCategoryPicker";
import ProductAvailability from "../../../../components/ProductAvailability";
import useObjectUrl from "../../../../hooks/useObjectUrl";
import CategoryMinimums from "../../../../components/common/CategoryMinimums";
import { CATEGORY_MINIMUMS, categoryMinimumErrors } from "../../../../utils/categoryMinimums";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@mui/material";
import { toast } from "sonner";
import {
  BadgeCheck,
  Box,
  ImagePlus,
  Info,
  Loader2,
  Package,
  RotateCcw,
  Tag,
  X,
} from "lucide-react";
import {
  Editor,
  EditorProvider,
  Toolbar,
  BtnBold,
  BtnItalic,
  BtnUnderline,
  BtnBulletList,
  BtnNumberedList,
  BtnUndo,
  BtnRedo,
  BtnLink,
  BtnClearFormatting,
} from "react-simple-wysiwyg";
import EntityAvatar from "../../../../components/common/EntityAvatar";
import { addProductVariants, getSingleProduct, setProductVariantAvailability, updateProduct } from "../../../../api/services";
import { UOM_OPTIONS } from "../../../../utils/uom";
import { CHAIN_PRICE_FIELDS, chainErrors, chainRate } from "../../../../utils/chainPricing";
import PacketToChainConversion from "./PacketToChainConversion";
import { sanitizeHtml } from "../../../../utils/sanitizeHtml";
import ConfirmDialog from "../../../../components/common/ConfirmDialog";
import VariantFields from "../ProductCreation/VariantFields";
import { variantErrors, variantPayload } from "../../../../utils/productVariants";

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const ALLOWED_TYPES = ["image/jpeg", "image/png"];

/* Matches what the Product schema marks required. */
const REQUIRED = [
  ["name", "Product name"],
  ["title", "Title"],
  ["sku", "SKU"],
  ["uom", "Unit of measure"],
  ["price", "Price"],
  ["stock", "Stock"],
];

const n = (v) => Number(v || 0);

const Section = ({ title, subtitle, icon, children }) => (
  <section className="rounded-2xl border border-slate-200/80 bg-white p-5">
    <div className="mb-4 flex items-start gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600">
        {icon}
      </span>
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold leading-tight text-slate-900">
          {title}
        </h3>
        {subtitle && (
          <p className="mt-0.5 text-[13px] text-slate-500">{subtitle}</p>
        )}
      </div>
    </div>
    {children}
  </section>
);

const Field = ({ label, required, hint, error, children }) => (
  <div>
    <div className="mb-1.5 flex items-baseline justify-between gap-2">
      <label className="text-[13.5px] font-semibold text-slate-700">
        {label}
        {required && <span className="ml-0.5 text-rose-500">*</span>}
      </label>
      {hint && <span className="text-[12px] text-slate-400">{hint}</span>}
    </div>
    {children}
    {error && <p className="mt-1 text-[12.5px] text-rose-600">{error}</p>}
  </div>
);

const inputClass = (invalid) =>
  `w-full rounded-xl border bg-white px-3.5 py-2.5 text-[14px] text-slate-800 outline-none transition placeholder:text-slate-400 ${
    invalid
      ? "border-rose-300 focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
      : "border-slate-200 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
  }`;

/* One object URL per file, released when it changes. The old modal called
   createObjectURL inline during render, minting a new URL every pass. */


const ImageSlot = ({ label, existing, file, onSelect, onClear }) => {
  const preview = useObjectUrl(file);

  const handle = (e) => {
    const selected = e.target.files?.[0];
    e.target.value = "";
    if (!selected) return;

    if (!ALLOWED_TYPES.includes(selected.type)) {
      toast.error("Product images must be JPG or PNG");
      return;
    }
    if (selected.size > MAX_FILE_SIZE) {
      toast.error("Image must be smaller than 5 MB");
      return;
    }

    onSelect(selected);
  };

  return (
    <label className="flex cursor-pointer items-center gap-4 rounded-xl border-2 border-dashed border-slate-200 p-3.5 transition hover:border-blue-400 hover:bg-blue-50/40">
      <EntityAvatar
        src={preview || existing}
        fallback={<ImagePlus size={20} />}
        className="h-20 w-20 rounded-xl"
        imgClassName="bg-white object-contain"
      />

      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-slate-800">
          {label}
        </span>
        <span className="mt-0.5 block truncate text-[12.5px] text-slate-500">
          {file ? file.name : existing ? "Current image" : "No image"}
        </span>
        <span className="block text-[12px] text-slate-400">
          {file ? "Will replace the current image" : "Click to replace · JPG or PNG, up to 5 MB"}
        </span>
      </span>

      {file && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onClear();
          }}
          title="Keep the current image"
          className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600">
          <X size={16} />
        </button>
      )}

      <input type="file" accept="image/jpeg,image/png" hidden onChange={handle} />
    </label>
  );
};

/* ------------------------------------------------------------------ */

const EditProductDetails = ({ product: initialProduct, variants = [], onClose, onSuccess }) => {
  const [selectedProduct, setSelectedProduct] = useState(null);
  const product = selectedProduct || initialProduct;
  const [additions, setAdditions] = useState([]);
  const [currentPackSize, setCurrentPackSize] = useState("");
  const [validateAdditions, setValidateAdditions] = useState(false);
  const [availability, setAvailability] = useState(null);
  const initial = useMemo(
    () => ({
      name: product?.name || "",
      title: product?.title || "",
      packSize: product?.packSize || "",
      /* The editor puts this straight onto the page as HTML, so it is
         cleaned first (utils/sanitizeHtml.js) */
      description: sanitizeHtml(product?.description || ""),
      category: product?.category || "",
      blockedStoreTypes: JSON.stringify(product?.blockedStoreTypes || []),
      sku: product?.sku || "",
      uom: product?.uom || "",
      packetsPerChain: product?.packetsPerChain ?? "",
      pricingUnit: product?.uom === "chain" ? product.pricingUnit || "chain" : "",
      price: product?.price ?? "",
      discountPrice: product?.discountPrice ?? "",
      gstPercentage: product?.gstPercentage ?? "",
      stock: product?.stock ?? "",
      minOrderQty: product?.minOrderQty ?? "",
      ...Object.fromEntries(CATEGORY_MINIMUMS.map(([key]) => [key, product?.[key] ?? ""])),
      retailerPrice: product?.retailerPrice ?? "",
      wholesalerPrice: product?.wholesalerPrice ?? "",
      distributorPrice: product?.distributorPrice ?? "",
      horecaPrice: product?.horecaPrice ?? "",
      ...(product?.uom === "chain" && Object.fromEntries(CHAIN_PRICE_FIELDS.map(field => [
        field, chainRate(product[field], product.packetsPerChain, product.pricingUnit),
      ]))),
    }),
    [product],
  );

  const [form, setForm] = useState(initial);
  const [certificates, setCertificates] = useState(product?.certificates || []);
  const [certDraft, setCertDraft] = useState("");
  const [frontImage, setFrontImage] = useState(null);
  const [backImage, setBackImage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState(false);
  const converting = initial.uom === "packet" && form.uom === "chain";

  useEffect(() => {
    setForm(initial);
    setCertificates(product?.certificates || []);
    setFrontImage(null);
    setBackImage(null);
    setTouched(false);
  }, [initial, product]);

  const set = (key) => (e) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const setPricingUnit = e => {
    const pricingUnit = e.target.value;
    setForm(prev => ({
      ...prev, pricingUnit,
      ...Object.fromEntries(CHAIN_PRICE_FIELDS.map(field => {
        const saved = chainRate(product[field], prev.packetsPerChain, prev.pricingUnit);
        const price = String(prev[field]) === String(saved) ? product[field]
          : prev[field] === "" ? "" : Number(prev[field]) * (prev.pricingUnit === "packet" ? prev.packetsPerChain : 1);
        return [field, chainRate(price, prev.packetsPerChain, pricingUnit)];
      })),
    }));
  };

  const errors = useMemo(() => {
    const found = {};

    REQUIRED.forEach(([key, label]) => {
      if (String(form[key] ?? "").trim() === "")
        found[key] = `${label} is required`;
    });

    if (form.price !== "" && n(form.price) < 0)
      found.price = "Price cannot be negative";
    if (form.stock !== "" && n(form.stock) < 0)
      found.stock = "Stock cannot be negative";

    if (
      form.discountPrice !== "" &&
      form.price !== "" &&
      n(form.discountPrice) > n(form.price)
    ) {
      found.discountPrice = "Discount price cannot exceed the price";
    }

    if (
      form.gstPercentage !== "" &&
      (n(form.gstPercentage) < 0 || n(form.gstPercentage) > 100)
    ) {
      found.gstPercentage = "GST must be between 0 and 100";
    }

    if (form.minOrderQty !== "" && n(form.minOrderQty) < 1) {
      found.minOrderQty = "Minimum order quantity must be at least 1";
    }
    if (product.variantGroupId && !form.packSize.trim()) found.packSize = "Enter a pack size";

    const chainValidation = chainErrors(form);
    for (const field of CHAIN_PRICE_FIELDS) {
      const saved = chainRate(product?.[field], form.packetsPerChain, form.pricingUnit);
      if (String(form[field]) === String(saved)) delete chainValidation[field];
    }
    return { ...found, ...categoryMinimumErrors(form), ...chainValidation };
  }, [form, product]);

  const show = (key) => (touched ? errors[key] : undefined);

  /* Lets the footer say whether there is anything worth saving */
  const dirty = useMemo(() => {
    const changedFields = Object.keys(initial).some(
      (key) => String(form[key] ?? "") !== String(initial[key] ?? ""),
    );

    const changedCerts =
      JSON.stringify(certificates) !==
      JSON.stringify(product?.certificates || []);

    return changedFields || changedCerts || Boolean(frontImage || backImage);
  }, [form, initial, certificates, product, frontImage, backImage]);

  const addCertificate = (raw) => {
    const value = String(raw || "").trim();
    if (!value || certificates.includes(value)) return;
    setCertificates((prev) => [...prev, value]);
  };

  const onCertKeyDown = (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addCertificate(certDraft);
      setCertDraft("");
      return;
    }
    if (e.key === "Backspace" && !certDraft && certificates.length) {
      setCertificates((prev) => prev.slice(0, -1));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (converting || loading || additions.length) return;
    setTouched(true);

    if (Object.keys(errors).length) {
      toast.error("Please fix the highlighted fields");
      return;
    }

    const data = new FormData();

    /* Only what was changed. Sending every field wrote back the stock shown
       when this form opened, undoing any orders placed in the meantime. A
       changed stock goes with the value it was changed from, and the server
       applies the difference to the current stock. */
    Object.entries(form).forEach(([key, value]) => {
      const next = String(value ?? "").trim();
      const original = form.uom === "chain" && CHAIN_PRICE_FIELDS.includes(key)
        ? chainRate(product[key], form.packetsPerChain, form.pricingUnit) : initial[key];
      if (next === String(original ?? "").trim()) return;

      data.append(key, next);
      if (key === "stock") {
        data.append("previousStock", String(initial.stock ?? "").trim());
      }
    });
    if (form.uom === "chain") data.set("pricingUnit", form.pricingUnit);
    data.set("previousUom", initial.uom);
    if (String(form.packetsPerChain) !== String(initial.packetsPerChain)) {
      data.set("previousPacketsPerChain", String(initial.packetsPerChain));
    }

    data.append("certificates", certificates.join(","));

    if (frontImage) data.append("frontImage", frontImage);
    if (backImage) data.append("backImage", backImage);

    try {
      setLoading(true);
      await updateProduct(product._id, data);

      toast.success(`${form.name.trim()} updated`);
      onSuccess?.();
      onClose();
    } catch (error) {
      /* The API returns useful messages, including a duplicate SKU. The old
         modal replaced all of them with one generic string. */
      toast.error(
        error?.response?.data?.message || "Could not update this product",
      );
    } finally {
      setLoading(false);
    }
  };

  const chooseVariant = async id => {
    setLoading(true);
    try {
      setSelectedProduct((await getSingleProduct(id)).product);
      setCurrentPackSize("");
      setValidateAdditions(false);
    } catch (error) {
      toast.error(error?.response?.data?.message || "Could not open this pack size");
    } finally { setLoading(false); }
  };

  const saveVariants = async () => {
    setValidateAdditions(true);
    if ((!product.packSize && !currentPackSize.trim()) || additions.some(row => Object.keys(variantErrors(row)).length)) return;
    setLoading(true);
    try {
      const result = await addProductVariants(product._id, { currentPackSize, variants: variantPayload(additions) });
      toast.success(`Added ${result.productIds.length} pack ${result.productIds.length === 1 ? "size" : "sizes"}`);
      onSuccess?.();
      onClose();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Could not add pack sizes");
    } finally { setLoading(false); }
  };

  const saveAvailability = async () => {
    setLoading(true);
    try {
      await setProductVariantAvailability(product._id, availability);
      toast.success(availability.blocked ? "Variant blocked" : "Variant unblocked");
      onSuccess?.();
      onClose();
    } catch (error) {
      toast.error(error?.response?.data?.message || "Could not change variant availability");
    } finally { setLoading(false); }
  };

  const reset = () => {
    setForm(initial);
    setCertificates(product?.certificates || []);
    setCertDraft("");
    setFrontImage(null);
    setBackImage(null);
    setTouched(false);
  };

  return (
    <><Dialog
      open
      onClose={loading ? undefined : onClose}
      maxWidth="md"
      fullWidth
      slotProps={{
        paper: {
          sx: {
            borderRadius: 3,
            overflow: "hidden",
            // the page colour of whichever theme is showing
            bgcolor: (theme) =>
              theme.palette.mode === "dark" ? theme.palette.background.default : "#f8fafc",
          },
        },
      }}>
      <form onSubmit={handleSubmit} noValidate className="flex max-h-[88vh] flex-col">
        {/* HEADER */}
        <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-5 py-4">
          <EntityAvatar
            src={product?.images?.front?.url}
            fallback={<Package size={18} />}
            className="h-11 w-11 rounded-xl"
            imgClassName="bg-white object-contain"
          />

          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[16px] font-semibold leading-tight text-slate-900">
              Edit product
            </h2>
            <p className="truncate text-[13px] text-slate-500">
              {product?.name}{product?.packSize && ` · ${product.packSize}`}
              {product?.sku && (
                <span className="ml-1.5 font-mono text-[12.5px] text-slate-400">
                  {product.sku}
                </span>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            aria-label="Close"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50">
            <X size={18} />
          </button>
        </header>

        {converting ? <PacketToChainConversion product={product} busy={loading} setBusy={setLoading}
          onBack={() => setForm(prev => ({ ...prev, uom: "packet" }))}
          onSuccess={() => { toast.success(`${product.name} converted to Chain`); onSuccess?.(); onClose(); }} /> : <>
        {/* BODY */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <Section
            title="Basic Information"
            subtitle="How the product is named and described."
            icon={<Package size={17} />}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="Product Name" required error={show("name")}>
                <input aria-label="Product Name"
                  value={form.name}
                  onChange={set("name")}
                  className={inputClass(show("name"))}
                />
              </Field>

              <Field label="Pack size" error={show("packSize")} required={!!product.variantGroupId}>
                <input aria-label="Pack size" value={form.packSize} onChange={set("packSize")} maxLength={40} placeholder="e.g. 250 g" className={inputClass(show("packSize"))} />
              </Field>
              <Field label="Title" required error={show("title")}>
                <input aria-label="Title"
                  value={form.title}
                  onChange={set("title")}
                  className={inputClass(show("title"))}
                />
              </Field>
            </div>

            <div className="mt-4">
              <Field label="Description" hint="optional">
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white transition focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
                  <EditorProvider>
                    <Toolbar className="flex flex-wrap gap-1 border-b border-slate-200 bg-slate-50 p-2">
                      <BtnBold />
                      <BtnItalic />
                      <BtnUnderline />
                      <BtnBulletList />
                      <BtnNumberedList />
                      <BtnLink />
                      <BtnUndo />
                      <BtnRedo />
                      <BtnClearFormatting />
                    </Toolbar>

                    <Editor
                      value={form.description}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          description: e.target.value,
                        }))
                      }
                      containerProps={{
                        className:
                          "min-h-[140px] p-4 text-[14px] text-slate-700 border-0 outline-none",
                      }}
                    />
                  </EditorProvider>
                </div>
              </Field>
            </div>
          </Section>

          <Section
            title="Classification"
            subtitle="How it is grouped and identified."
            icon={<Tag size={17} />}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Field label="Category" error={show("category")}>
                <ProductCategoryPicker value={form.category} onSelect={category => setForm(prev => ({ ...prev, category }))} className={inputClass(show("category"))} />
              </Field>

              <Field label="SKU" required error={show("sku")} hint="must be unique">
                <input aria-label="SKU"
                  value={form.sku}
                  onChange={set("sku")}
                  className={`${inputClass(show("sku"))} font-mono`}
                />
              </Field>

              <Field
                label="Unit of Measure"
                required
                error={show("uom")}
                hint={form.uom === "packet" ? "prices are per packet" : undefined}>
                <select
                  aria-label="Unit of measure"
                  value={form.uom}
                  onChange={event => {
                    if (event.target.value === "chain" && initial.uom === "packet" && dirty) {
                      toast.error("Save or revert your other product changes before starting the conversion.");
                      return;
                    }
                    set("uom")(event);
                  }}
                  disabled={initial.uom === "chain"}
                  className={inputClass(show("uom"))}>
                  <option value="">Select</option>
                  {UOM_OPTIONS.filter(u => u.value !== "chain" || ["chain", "packet"].includes(initial.uom)).map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                  {/* A product saved long ago with a unit no longer offered
                      keeps it until another one is chosen */}
                  {form.uom && !UOM_OPTIONS.some((u) => u.value === form.uom) && (
                    <option value={form.uom}>{form.uom}</option>
                  )}
                </select>
              </Field>
              {form.uom === "chain" && <Field label="Packets per chain" required error={show("packetsPerChain")}>
                <input aria-label="Packets per chain" type="number" min="1" step="1"
                  value={form.packetsPerChain} onChange={set("packetsPerChain")}
                  className={inputClass(show("packetsPerChain"))} />
                <p className="mt-2 text-xs text-slate-500">Size changes require all orders containing this product to be delivered or cancelled. Stock and minimums remain in chains; check that your stock matches the new packing.</p>
              </Field>}
            </div>
          </Section>

          <Section
            title="Pricing & Inventory"
            subtitle="Base price, tax and what is in stock."
            icon={<Box size={17} />}>
            {form.uom === "chain" && <div className="mb-4 max-w-sm">
              <Field label="Enter prices per" error={show("pricingUnit")} hint="Stock and minimum quantities are in whole chains.">
                <select aria-label="Enter prices per" value={form.pricingUnit} onChange={setPricingUnit} className={inputClass(show("pricingUnit"))}>
                  <option value="chain">Chain</option><option value="packet">Packet</option>
                </select>
              </Field>
              {String(form.packetsPerChain) !== String(initial.packetsPerChain) && <p className="mt-2 text-xs text-slate-500">
                {form.pricingUnit === "packet" ? "The entered packet prices will apply to the new number of packets in each chain. Review prices before saving." : "Prices remain per chain unless you change them. Review prices before saving."}
              </p>}
            </div>}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Price" required error={show("price")}>
                <input aria-label="Price"
                  type="number"
                  min="0"
                  step={form.uom === "chain" ? "any" : "0.01"}
                  value={form.price}
                  onChange={set("price")}
                  className={inputClass(show("price"))}
                />
              </Field>

              <Field label="Discount Price" hint="optional" error={show("discountPrice")}>
                <input aria-label="Discount Price"
                  type="number"
                  min="0"
                  step={form.uom === "chain" ? "any" : "0.01"}
                  value={form.discountPrice}
                  onChange={set("discountPrice")}
                  className={inputClass(show("discountPrice"))}
                />
              </Field>

              <Field label="GST %" error={show("gstPercentage")}>
                <input aria-label="GST %"
                  type="number"
                  min="0"
                  max="100"
                  value={form.gstPercentage}
                  onChange={set("gstPercentage")}
                  className={inputClass(show("gstPercentage"))}
                />
              </Field>

              <Field label="Stock" required error={show("stock")}>
                <input aria-label="Stock"
                  type="number"
                  min="0"
                  value={form.stock}
                  onChange={set("stock")}
                  className={inputClass(show("stock"))}
                />
              </Field>
            </div>

            <CategoryMinimums form={form} onChange={set} errors={touched ? errors : {}} />
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="Min Order Qty" error={show("minOrderQty")}>
                <input aria-label="Min Order Qty"
                  type="number"
                  min="1"
                  value={form.minOrderQty}
                  onChange={set("minOrderQty")}
                  className={inputClass(show("minOrderQty"))}
                />
              </Field>

              <Field label="Certificates" hint="optional">
                <div className="rounded-xl border border-slate-200 bg-white p-2 transition focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {certificates.map((cert) => (
                      <span
                        key={cert}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 py-1 pl-2.5 pr-1 text-[13px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                        <BadgeCheck size={12} />
                        {cert}
                        <button
                          type="button"
                          onClick={() =>
                            setCertificates((prev) =>
                              prev.filter((c) => c !== cert),
                            )
                          }
                          aria-label={`Remove ${cert}`}
                          className="rounded p-0.5 text-emerald-500 transition hover:bg-emerald-100">
                          <X size={12} />
                        </button>
                      </span>
                    ))}

                    <input
                      value={certDraft}
                      onChange={(e) => setCertDraft(e.target.value)}
                      onKeyDown={onCertKeyDown}
                      onBlur={() => {
                        if (certDraft) {
                          addCertificate(certDraft);
                          setCertDraft("");
                        }
                      }}
                      placeholder={certificates.length ? "Add another" : "FSSAI, ISO…"}
                      className="min-w-[8rem] flex-1 bg-transparent px-1.5 py-1 text-[14px] text-slate-800 outline-none placeholder:text-slate-400"
                    />
                  </div>
                </div>
              </Field>
            </div>
          </Section>

          <Section
            title="Role-Based Pricing"
            subtitle="Per store type. Clear a field to fall back to the standard price."
            icon={<Tag size={17} />}>
            <ProductAvailability value={form.blockedStoreTypes} onChange={value => setForm(prev => ({ ...prev, blockedStoreTypes: value }))} />
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
              <Info size={15} className="mt-0.5 shrink-0 text-blue-600" />
              <p className="text-[13px] leading-relaxed text-blue-800">
                A tier left empty charges the standard price at order time. Only
                fill in the ones that genuinely differ.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[
                ["retailerPrice", "Retailer Price"],
                ["wholesalerPrice", "Wholesaler Price"],
                ["distributorPrice", "Distributor Price"],
                ["horecaPrice", "HoReCa Price"],
              ].map(([key, label]) => (
                <Field key={key} label={label} hint="optional">
                  <input
                    type="number"
                    min="0"
                    step={form.uom === "chain" ? "any" : "0.01"}
                    value={form[key]}
                    onChange={set(key)}
                    placeholder="—"
                    className={inputClass(false)}
                  />
                </Field>
              ))}
            </div>
          </Section>

          <Section title="Pack sizes" icon={<Box size={17} />}>
            {variants.length > 1 && <label className="mb-4 block text-sm font-medium text-slate-700">Edit pack size
              <select className={inputClass(false)} value={product._id} disabled={loading || dirty || additions.length > 0}
                onChange={event => chooseVariant(event.target.value)}>
                {variants.map(row => <option key={row._id} value={row._id}>{[row.packSize, row.sku, row.variantBlocked && "Blocked"].filter(Boolean).join(" · ")}</option>)}
              </select>
            </label>}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3">
              <div>
                <div className="text-sm font-semibold text-slate-800">{product.packSize || product.sku}</div>
                <div className="text-xs text-slate-500">{product.variantBlocked ? "Blocked for new orders" : product.status === "INACTIVE" ? "Inactive" : "Available subject to stock and store type"}</div>
              </div>
              <button type="button" className={`rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${product.variantBlocked ? "border-emerald-200 text-emerald-700" : "border-rose-200 text-rose-700"}`}
                disabled={loading || dirty || additions.length > 0} onClick={() => setAvailability({ blocked: !product.variantBlocked, requestId: crypto.randomUUID() })}>
                {product.variantBlocked ? "Unblock variant" : "Block variant"}
              </button>
            </div>
            {dirty && <p className="mb-3 text-sm text-slate-500">Save or revert your changes before managing pack sizes.</p>}
            {additions.length > 0 && !product.packSize && <div className="mb-3">
              <label className="block text-sm font-medium text-slate-700">Pack size of the existing SKU
                <input className={inputClass(validateAdditions && !currentPackSize.trim())} value={currentPackSize} maxLength={40}
                  onChange={event => setCurrentPackSize(event.target.value)} placeholder="e.g. 100 g" />
              </label>
              {validateAdditions && !currentPackSize.trim() && <p className="mt-1 text-xs text-rose-700">Enter the size of the existing SKU.</p>}
            </div>}
            <VariantFields rows={additions} onChange={setAdditions} validate={validateAdditions} disabled={loading || dirty} />
            {additions.length > 0 && <button type="button" onClick={saveVariants} disabled={loading || dirty}
              className="mt-3 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Save new pack sizes</button>}
          </Section>

          <Section
            title="Product Images"
            subtitle="Leave a slot untouched to keep the current image."
            icon={<ImagePlus size={17} />}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <ImageSlot
                label="Front Image"
                existing={product?.images?.front?.url}
                file={frontImage}
                onSelect={setFrontImage}
                onClear={() => setFrontImage(null)}
              />
              <ImageSlot
                label="Back Image"
                existing={product?.images?.back?.url}
                file={backImage}
                onSelect={setBackImage}
                onClear={() => setBackImage(null)}
              />
            </div>
          </Section>
        </div>

        {/* FOOTER */}
        <footer className="flex shrink-0 flex-wrap items-center gap-3 border-t border-slate-200 bg-white px-5 py-4">
          <p className="w-full text-[12.5px] text-slate-400 sm:w-auto">
            {dirty ? "Unsaved changes" : "No changes yet"}
          </p>

          <div className="ml-auto flex max-w-full flex-wrap justify-end gap-2.5">
            <button
              type="button"
              onClick={reset}
              disabled={loading || !dirty}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-[13.5px] font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50">
              <RotateCcw size={14} />
              Revert
            </button>

            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-[13.5px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
              Cancel
            </button>

            <button
              type="submit"
              disabled={loading || !dirty || additions.length > 0}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-[13.5px] font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50">
              {loading && <Loader2 size={15} className="animate-spin" />}
              {loading ? "Saving…" : "Save changes"}
            </button>
          </div>
        </footer>
        </>}
      </form>
    </Dialog>
    <ConfirmDialog open={Boolean(availability)} busy={loading} tone={availability?.blocked ? "warning" : "success"}
      title={availability?.blocked ? "Block this variant?" : "Unblock this variant?"}
      description={availability?.blocked ? "Agents cannot order this size while it is blocked. Existing orders and invoices are kept."
        : "This size can be ordered again wherever its stock and store-type rules allow."}
      confirmLabel={availability?.blocked ? "Block variant" : "Unblock variant"}
      onClose={() => setAvailability(null)} onConfirm={saveAvailability} />
    </>
  );
};

export default EditProductDetails;
