import ProductCategory from "../models/ProductCategory.js";

const initialCategories = ["Blended Spices", "Whole Spices", "Dry Fruits"];
const cleanName = value => value.trim().replace(/\s+/g, " ").normalize("NFC");
const keyOf = name => name.toLowerCase();
const initialNames = new Map(initialCategories.map(name => [keyOf(name), name]));
const storeTypes = new Set(["retailer", "retailers", "wholesaler", "wholesalers", "distributor", "distributors", "horeca"]);

export async function readProductCategory(value, previous, session = null) {
  if (typeof previous === "string" && value === previous) return previous;
  if (typeof value === "string") {
    const key = keyOf(cleanName(value));
    if (initialNames.has(key)) return initialNames.get(key);
    const custom = await ProductCategory.findById(key).select("name").session(session).lean();
    if (custom) return custom.name;
  }
  throw new Error("Select an existing product category.");
}

export async function listProductCategories(_req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const custom = await ProductCategory.find().sort({ _id: 1 }).select("name").lean();
    return res.json({ success: true, categories: [...initialCategories, ...custom.map(row => row.name)] });
  } catch {
    return res.status(500).json({ success: false, message: "Could not load product categories." });
  }
}

export async function createProductCategory(req, res) {
  const value = req.body?.name;
  const name = typeof value === "string" ? cleanName(value) : "";
  if (!name || name.length > 60 || /[\p{C}<>]/u.test(name)) {
    return res.status(400).json({ success: false, message: "Enter a category name of 1 to 60 characters." });
  }
  const key = keyOf(name);
  if (storeTypes.has(key.replace(/[^a-z]/g, ""))) {
    return res.status(400).json({ success: false, message: "Store types cannot be used as product categories." });
  }
  const duplicate = () => res.status(409).json({ success: false, message: "That product category already exists." });
  if (initialNames.has(key)) return duplicate();
  try {
    await ProductCategory.create({ _id: key, name });
    return res.status(201).json({ success: true, category: name });
  } catch (error) {
    if (error.code === 11000) return duplicate();
    return res.status(500).json({ success: false, message: "Could not add the product category." });
  }
}
