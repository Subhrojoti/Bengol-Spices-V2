import multer from "multer";
import { cloudinaryStorage } from "../utils/cloudinaryStorage.js";
import crypto from "crypto";
import cloudinary from "../config/cloudinary.js";

const storage = cloudinaryStorage({
  cloudinary,
  params: (req, file) => {
    let folder = "bengol_spices/others";
    const routePath = req.originalUrl.split("?")[0];

    // Delivery partner documents
    if (routePath.includes("/delivery-partner")) {
      folder = "bengol_spices/delivery_partners";
    }

    // Agent documents
    if (routePath.includes("/agent")) {
      folder = "bengol_spices/agents";
    }
    // Products documents
    if (routePath.includes("/products")) {
      folder = "bengol_spices/products";
    }
    // Employee documents
    if (routePath.includes("/employee")) {
      folder = "bengol_spices/employees";
    }

    /* The uploader chooses the file name, and it was dropped into the
       public id as-is. A Cloudinary public id treats "/" as a folder
       separator, so a file named "../../logo.png" produced an id that
       climbed out of the folder chosen above and could land on, or
       overwrite, an unrelated asset. Everything outside a small safe set is
       replaced, and the length is capped so a very long name cannot push
       the id past what Cloudinary accepts. */
    const baseName = String(file.originalname || "file")
      .split(/[\\/]/)
      .pop()
      .replace(/\.[^.]*$/, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);

    /* These files are identity documents (Aadhaar, PAN, licences) and are
       reachable by anyone who has their address. The address was the upload
       time plus the file's own name, which for "aadhaar.jpg" leaves only
       the time to guess. A random part makes it unguessable. */
    const random = crypto.randomBytes(8).toString("hex");

    return {
      folder,
      allowed_formats: req.method === "PATCH" && req.route?.path === "/stores/:consumerId"
        ? ["jpg", "jpeg", "png"] : ["jpg", "jpeg", "png", "pdf"],
      public_id: `${Date.now()}-${random}-${baseName || "file"}`,
    };
  },
});

/* Only the size of each file was limited. A form could still carry any
   number of files and fields, and a megabyte of text in each field. These
   are far above what any form in the panels or the apps sends. */
export const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 6,
    fields: 60,
    fieldSize: 1024 * 1024,
    parts: 70,
  },
});
