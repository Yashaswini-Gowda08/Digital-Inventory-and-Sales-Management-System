
const express = require("express");
const cors = require("cors");
const nodemailer = require("nodemailer");
const bcrypt = require("bcryptjs");
const session = require("express-session");
const path = require("path");
require("dotenv").config();

const app = express();
const db = require("./db");

// ==========================================
// MIDDLEWARE
// ==========================================

app.use(cors({
    origin: "http://localhost:3000",
    credentials: true
}));

// Allows product images encoded as Base64.
app.use(express.json({ limit: "10mb" }));

app.use(session({
    secret: process.env.SESSION_SECRET || "inventory-management-session-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: false,
        sameSite: "lax",
        maxAge: 24 * 60 * 60 * 1000
    }
}));

// ==========================================
// AUTHENTICATION MIDDLEWARE
// ==========================================

function requireAuth(req, res, next) {
    if (!req.session.user) {
        return res.status(401).json({
            message: "Please login first."
        });
    }

    next();
}

function requireAdmin(req, res, next) {
    if (!req.session.user || req.session.user.role !== "admin") {
        return res.status(403).json({
            message: "Admin access only."
        });
    }

    next();
}

function requireCustomer(req, res, next) {
    if (!req.session.user || req.session.user.role !== "customer") {
        return res.status(403).json({
            message: "Customer access only."
        });
    }

    next();
}

// ==========================================
// AUTH SESSION
// ==========================================

app.get("/api/auth/me", (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({
            message: "Not logged in."
        });
    }

    res.json({
        user: req.session.user
    });
});

// ==========================================
// CUSTOMER REGISTRATION
// ==========================================

app.post("/api/auth/register", async (req, res) => {
    const { name, phone, username, password } = req.body;

    if (!name || !phone || !username || !password) {
        return res.status(400).json({
            message: "Please fill all fields."
        });
    }

    const cleanName = String(name).trim();
    const cleanPhone = String(phone).trim();
    const cleanUsername = String(username).trim();

    if (!/^\d{10}$/.test(cleanPhone)) {
        return res.status(400).json({
            message: "Phone number must contain exactly 10 digits."
        });
    }

    if (String(password).length < 8) {
        return res.status(400).json({
            message: "Password must contain at least 8 characters."
        });
    }

    let connection;

    try {
        const passwordHash = await bcrypt.hash(password, 10);

        connection = await db.getConnection();
        await connection.beginTransaction();

        const [customerResult] = await connection.execute(
            "INSERT INTO customers (name, phone) VALUES (?, ?)",
            [cleanName, cleanPhone]
        );

        await connection.execute(
            `INSERT INTO users
             (customer_id, username, password_hash, role)
             VALUES (?, ?, ?, 'customer')`,
            [customerResult.insertId, cleanUsername, passwordHash]
        );

        await connection.commit();

        res.status(201).json({
            message: "Account created successfully. Please login."
        });

    } catch (error) {
        if (connection) {
            await connection.rollback();
        }

        console.error("Registration error:", error);

        res.status(500).json({
            message: error.code === "ER_DUP_ENTRY"
                ? "Username already exists."
                : "Registration failed."
        });

    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// LOGIN
// ==========================================

app.post("/api/auth/login", async (req, res) => {
    const { username, password, role } = req.body;

    if (!username || !password || !role) {
        return res.status(400).json({
            message: "Please fill all fields."
        });
    }

    if (!["admin", "customer"].includes(role)) {
        return res.status(400).json({
            message: "Invalid account role."
        });
    }

    try {
        const [users] = await db.execute(
            `SELECT id, username, password_hash, role, customer_id
             FROM users
             WHERE username = ?`,
            [String(username).trim()]
        );

        if (users.length === 0) {
            return res.status(401).json({
                message: "Invalid username or password."
            });
        }

        const user = users[0];

        const passwordMatch = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatch || user.role !== role) {
            return res.status(401).json({
                message: "Invalid username, password or role."
            });
        }

        req.session.regenerate(error => {
            if (error) {
                console.error("Session error:", error);

                return res.status(500).json({
                    message: "Login failed."
                });
            }

            req.session.user = {
                id: user.id,
                username: user.username,
                role: user.role,
                customer_id: user.customer_id
            };

            req.session.save(saveError => {
                if (saveError) {
                    console.error("Session save error:", saveError);

                    return res.status(500).json({
                        message: "Could not save login session."
                    });
                }

                res.json({
                    message: "Login successful.",
                    user: req.session.user
                });
            });
        });

    } catch (error) {
        console.error("Login error:", error);

        res.status(500).json({
            message: "Login failed."
        });
    }
});

// ==========================================
// LOGOUT - ADMIN AND CUSTOMER
// ==========================================

app.post("/api/auth/logout", (req, res) => {
    if (!req.session) {
        res.clearCookie("connect.sid");

        return res.json({
            message: "Logged out successfully."
        });
    }

    req.session.destroy(error => {
        if (error) {
            console.error("Logout error:", error);

            return res.status(500).json({
                message: "Logout failed."
            });
        }

        res.clearCookie("connect.sid", {
            httpOnly: true,
            sameSite: "lax",
            secure: false
        });

        res.json({
            message: "Logged out successfully."
        });
    });
});

// ==========================================
// EMAIL AND NOTIFICATIONS
// ==========================================

async function sendLowStockEmail(product) {
    const { EMAIL_USER, EMAIL_PASS, EMAIL_TO } = process.env;

    if (!EMAIL_USER || !EMAIL_PASS || !EMAIL_TO) {
        console.log("Email settings are not configured.");
        return false;
    }

    try {
        const transporter = nodemailer.createTransport({
            service: "gmail",
            auth: {
                user: EMAIL_USER,
                pass: EMAIL_PASS
            }
        });

        await transporter.sendMail({
            from: EMAIL_USER,
            to: EMAIL_TO,
            subject: `Low Stock Alert: ${product.name}`,
            text: `Low stock alert!

Product: ${product.name}
Current Quantity: ${product.quantity}
Minimum Stock: ${product.min_stock}

Please restock this product.`
        });

        return true;

    } catch (error) {
        console.error("Email sending failed:", error.message);
        return false;
    }
}

async function saveLowStockNotification(product) {
    try {
        await db.query(
            `INSERT INTO notifications
             (product_name, message, status)
             VALUES (?, ?, ?)`,
            [
                product.name,
                `Low stock alert! Current quantity: ${product.quantity}. Minimum stock: ${product.min_stock}.`,
                "Pending"
            ]
        );
    } catch (error) {
        console.error("Notification error:", error.message);
    }
}

async function saveStockRestoredNotification(product) {
    try {
        await db.query(
            `INSERT INTO notifications
             (product_name, message, status)
             VALUES (?, ?, ?)`,
            [
                product.name,
                `Stock restored! Current quantity: ${product.quantity}. Minimum stock: ${product.min_stock}.`,
                "Pending"
            ]
        );
    } catch (error) {
        console.error("Notification error:", error.message);
    }
}

// ==========================================
// TEST ROUTES
// ==========================================

app.get("/api/test", (req, res) => {
    res.json({
        message: "Inventory Management Backend is running!"
    });
});

app.get("/api/db-test", async (req, res) => {
    try {
        await db.query("SELECT 1");

        res.json({
            message: "MySQL connected successfully!"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "MySQL connection failed."
        });
    }
});

// ==========================================
// ADMIN PRODUCTS
// ==========================================

app.get("/api/products", requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            "SELECT * FROM products ORDER BY id DESC"
        );

        res.json(rows);

    } catch (error) {
        console.error("Fetch products error:", error);

        res.status(500).json({
            message: "Failed to fetch products."
        });
    }
});

// ADD PRODUCT
app.post("/api/products", requireAdmin, async (req, res) => {
    try {
        const {
            name,
            category,
            price,
            quantity,
            minStock,
            min_stock,
            image_url,
            image
        } = req.body;

        const productPrice = Number(price);
        const productQuantity = Number(quantity);
        const minimumStock = Number(minStock ?? min_stock ?? 5);

        const productCategory = String(category || "General").trim();
        const productImage = image_url || image || null;

        if (
            typeof name !== "string" ||
            !name.trim() ||
            price === "" ||
            price === undefined ||
            quantity === "" ||
            quantity === undefined ||
            !Number.isFinite(productPrice) ||
            productPrice < 0 ||
            !Number.isInteger(productQuantity) ||
            productQuantity < 0 ||
            !Number.isInteger(minimumStock) ||
            minimumStock < 0
        ) {
            return res.status(400).json({
                message: "Enter valid product details."
            });
        }

        const [result] = await db.query(
            `INSERT INTO products
             (name, category, quantity, price, min_stock, image_url)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
                name.trim(),
                productCategory,
                productQuantity,
                productPrice,
                minimumStock,
                productImage
            ]
        );

        res.status(201).json({
            message: "Product added successfully!",
            id: result.insertId
        });

    } catch (error) {
        console.error("Add product error:", error);

        res.status(500).json({
            message: "Failed to add product."
        });
    }
});

// UPDATE PRODUCT
app.put("/api/products/:id", requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);

        const {
            name,
            category,
            price,
            quantity,
            minStock,
            min_stock,
            image_url,
            image
        } = req.body;

        const productPrice = Number(price);
        const productQuantity = Number(quantity);
        const minimumStock = Number(minStock ?? min_stock ?? 5);

        if (
            !Number.isInteger(id) ||
            id <= 0 ||
            typeof name !== "string" ||
            !name.trim() ||
            price === "" ||
            price === undefined ||
            quantity === "" ||
            quantity === undefined ||
            !Number.isFinite(productPrice) ||
            productPrice < 0 ||
            !Number.isInteger(productQuantity) ||
            productQuantity < 0 ||
            !Number.isInteger(minimumStock) ||
            minimumStock < 0
        ) {
            return res.status(400).json({
                message: "Enter valid product details."
            });
        }

        const [oldProducts] = await db.query(
            `SELECT id, name, quantity, min_stock, image_url, category
             FROM products
             WHERE id = ?`,
            [id]
        );

        if (oldProducts.length === 0) {
            return res.status(404).json({
                message: "Product not found."
            });
        }

        const oldProduct = oldProducts[0];

        // If no new image is supplied, preserve the existing image.
        const newImage =
            image_url !== undefined
                ? image_url
                : image !== undefined
                    ? image
                    : oldProduct.image_url;

        const newCategory =
            typeof category === "string" && category.trim()
                ? category.trim()
                : oldProduct.category || "General";

        await db.query(
            `UPDATE products
             SET name = ?,
                 category = ?,
                 price = ?,
                 quantity = ?,
                 min_stock = ?,
                 image_url = ?
             WHERE id = ?`,
            [
                name.trim(),
                newCategory,
                productPrice,
                productQuantity,
                minimumStock,
                newImage,
                id
            ]
        );

        if (
            Number(oldProduct.quantity) > Number(oldProduct.min_stock) &&
            productQuantity <= minimumStock
        ) {
            const updated = {
                name: name.trim(),
                quantity: productQuantity,
                min_stock: minimumStock
            };

            await sendLowStockEmail(updated);
            await saveLowStockNotification(updated);
        }

        if (
            Number(oldProduct.quantity) <= Number(oldProduct.min_stock) &&
            productQuantity > minimumStock
        ) {
            await saveStockRestoredNotification({
                name: name.trim(),
                quantity: productQuantity,
                min_stock: minimumStock
            });
        }

        res.json({
            message: "Product updated successfully!"
        });

    } catch (error) {
        console.error("Update product error:", error);

        res.status(500).json({
            message: "Failed to update product."
        });
    }
});

// DELETE PRODUCT
app.delete("/api/products/:id", requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                message: "Invalid product ID."
            });
        }

        const [result] = await db.query(
            "DELETE FROM products WHERE id = ?",
            [id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: "Product not found."
            });
        }

        res.json({
            message: "Product deleted successfully!"
        });

    } catch (error) {
        console.error("Delete product error:", error);

        res.status(500).json({
            message: "Failed to delete product."
        });
    }
});

// ==========================================
// ADMIN CUSTOMERS
// ==========================================

app.get("/api/customers", requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            "SELECT * FROM customers ORDER BY id DESC"
        );

        res.json(rows);

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to fetch customers."
        });
    }
});

app.post("/api/customers", requireAdmin, async (req, res) => {
    try {
        const { name, phone } = req.body;
        const cleanPhone = String(phone || "").trim();

        if (
            typeof name !== "string" ||
            !name.trim() ||
            !/^\d{10}$/.test(cleanPhone)
        ) {
            return res.status(400).json({
                message: "Enter a valid name and 10-digit phone number."
            });
        }

        const [result] = await db.query(
            "INSERT INTO customers (name, phone) VALUES (?, ?)",
            [name.trim(), cleanPhone]
        );

        res.status(201).json({
            message: "Customer added successfully!",
            id: result.insertId
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to add customer."
        });
    }
});

app.put("/api/customers/:id", requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { name, phone } = req.body;
        const cleanPhone = String(phone || "").trim();

        if (
            !Number.isInteger(id) ||
            id <= 0 ||
            typeof name !== "string" ||
            !name.trim() ||
            !/^\d{10}$/.test(cleanPhone)
        ) {
            return res.status(400).json({
                message: "Enter valid customer details."
            });
        }

        const [result] = await db.query(
            "UPDATE customers SET name = ?, phone = ? WHERE id = ?",
            [name.trim(), cleanPhone, id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: "Customer not found."
            });
        }

        res.json({
            message: "Customer updated successfully!"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to update customer."
        });
    }
});

app.delete("/api/customers/:id", requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                message: "Invalid customer ID."
            });
        }

        const [result] = await db.query(
            "DELETE FROM customers WHERE id = ?",
            [id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: "Customer not found."
            });
        }

        res.json({
            message: "Customer deleted successfully!"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to delete customer."
        });
    }
});

// ==========================================
// ADMIN SALES
// ==========================================

app.get("/api/sales", requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT
                id AS saleId,
                customer_name AS customer,
                product_name AS product,
                quantity,
                price,
                total,
                COALESCE(transaction_id, id) AS transactionId,
                DATE_FORMAT(sale_date, '%d/%m/%Y') AS date
            FROM sales
            ORDER BY id DESC
        `);

        res.json(rows);

    } catch (error) {
        console.error("Fetch sales error:", error);

        res.status(500).json({
            message: "Failed to fetch sales."
        });
    }
});

// RECORD ADMIN SALE
app.post("/api/sales", requireAdmin, async (req, res) => {
    const { customer } = req.body;

    const items = Array.isArray(req.body.items)
        ? req.body.items
        : req.body.product
            ? [{
                product: req.body.product,
                quantity: req.body.quantity
            }]
            : [];

    if (
        typeof customer !== "string" ||
        !customer.trim() ||
        items.length === 0
    ) {
        return res.status(400).json({
            message: "Invalid sale details."
        });
    }

    let connection;
    let transactionStarted = false;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [customers] = await connection.query(
            "SELECT id FROM customers WHERE name = ?",
            [customer.trim()]
        );

        if (customers.length === 0) {
            const error = new Error("Customer not found.");
            error.statusCode = 404;
            throw error;
        }

        const productTotals = new Map();
        const saleItems = [];

        for (const item of items) {
            const productName = String(item.product || "").trim();
            const quantity = Number(item.quantity);

            if (
                !productName ||
                !Number.isInteger(quantity) ||
                quantity <= 0
            ) {
                const error = new Error("Invalid sale details.");
                error.statusCode = 400;
                throw error;
            }

            const [products] = await connection.query(
                `SELECT id, name, quantity, price, min_stock
                 FROM products
                 WHERE name = ?
                 FOR UPDATE`,
                [productName]
            );

            if (products.length === 0) {
                const error = new Error(`Product not found: ${productName}`);
                error.statusCode = 404;
                throw error;
            }

            const product = products[0];

            saleItems.push({ product, quantity });

            const existing = productTotals.get(product.id);

            if (existing) {
                existing.quantity += quantity;
            } else {
                productTotals.set(product.id, {
                    product,
                    quantity
                });
            }
        }

        for (const entry of productTotals.values()) {
            if (entry.quantity > Number(entry.product.quantity)) {
                const error = new Error(
                    "Insufficient stock for " + entry.product.name
                );
                error.statusCode = 400;
                throw error;
            }
        }

        let transactionId = null;
        let grandTotal = 0;

        for (const item of saleItems) {
            const price = Number(item.product.price);
            const total = Number((price * item.quantity).toFixed(2));

            grandTotal += total;

            const [result] = await connection.query(
                `INSERT INTO sales
                 (customer_name, product_name, quantity, price, total,
                  sale_date, transaction_id)
                 VALUES (?, ?, ?, ?, ?, CURDATE(), ?)`,
                [
                    customer.trim(),
                    item.product.name,
                    item.quantity,
                    price,
                    total,
                    transactionId
                ]
            );

            if (transactionId === null) {
                transactionId = result.insertId;

                await connection.query(
                    "UPDATE sales SET transaction_id = ? WHERE id = ?",
                    [transactionId, transactionId]
                );
            }
        }

        for (const entry of productTotals.values()) {
            await connection.query(
                "UPDATE products SET quantity = quantity - ? WHERE id = ?",
                [entry.quantity, entry.product.id]
            );
        }

        await connection.commit();
        transactionStarted = false;

        for (const entry of productTotals.values()) {
            const oldQuantity = Number(entry.product.quantity);
            const newQuantity = oldQuantity - entry.quantity;
            const minimumStock = Number(entry.product.min_stock);

            if (
                oldQuantity > minimumStock &&
                newQuantity <= minimumStock
            ) {
                const product = {
                    name: entry.product.name,
                    quantity: newQuantity,
                    min_stock: minimumStock
                };

                await sendLowStockEmail(product);
                await saveLowStockNotification(product);
            }
        }

        res.status(201).json({
            message: "Sale recorded successfully!",
            transactionId,
            total: Number(grandTotal.toFixed(2))
        });

    } catch (error) {
        if (connection && transactionStarted) {
            await connection.rollback();
        }

        console.error("Sale error:", error);

        res.status(error.statusCode || 500).json({
            message: error.message || "Failed to record sale."
        });

    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// ADMIN NOTIFICATIONS
// ==========================================

app.get("/api/notifications", requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            "SELECT * FROM notifications ORDER BY id DESC"
        );

        res.json(rows);

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to fetch notifications."
        });
    }
});

// MARK NOTIFICATION AS READ
app.put("/api/notifications/:id", requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                message: "Invalid notification ID."
            });
        }

        const [result] = await db.query(
            "UPDATE notifications SET status = ? WHERE id = ?",
            ["Read", id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: "Notification not found."
            });
        }

        res.json({
            message: "Notification marked as read!"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to update notification."
        });
    }
});

// DELETE NOTIFICATION
app.delete("/api/notifications/:id", requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                message: "Invalid notification ID."
            });
        }

        const [result] = await db.query(
            "DELETE FROM notifications WHERE id = ?",
            [id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: "Notification not found."
            });
        }

        res.json({
            message: "Notification deleted successfully!"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: "Failed to delete notification."
        });
    }
});

// ==========================================
// SHARED SALE RECORDING FUNCTION FOR BUYER
// ==========================================

async function recordSale(connection, customerName, items) {
    const productTotals = new Map();
    const saleItems = [];

    for (const item of items) {
        const productId = Number(item.product_id);
        const quantity = Number(item.quantity);

        if (
            !Number.isInteger(productId) ||
            productId <= 0 ||
            !Number.isInteger(quantity) ||
            quantity <= 0
        ) {
            const error = new Error("Invalid product or quantity.");
            error.statusCode = 400;
            throw error;
        }

        const [products] = await connection.query(
            `SELECT id, name, quantity, price, min_stock
             FROM products
             WHERE id = ?
             FOR UPDATE`,
            [productId]
        );

        if (products.length === 0) {
            const error = new Error("Product not found.");
            error.statusCode = 404;
            throw error;
        }

        const product = products[0];

        saleItems.push({ product, quantity });

        const existing = productTotals.get(product.id);

        if (existing) {
            existing.quantity += quantity;
        } else {
            productTotals.set(product.id, {
                product,
                quantity
            });
        }
    }

    for (const entry of productTotals.values()) {
        if (entry.quantity > Number(entry.product.quantity)) {
            const error = new Error(
                "Insufficient stock for " + entry.product.name
            );
            error.statusCode = 400;
            throw error;
        }
    }

    let transactionId = null;
    let grandTotal = 0;

    for (const item of saleItems) {
        const price = Number(item.product.price);
        const total = Number((price * item.quantity).toFixed(2));

        grandTotal += total;

        const [result] = await connection.query(
            `INSERT INTO sales
             (customer_name, product_name, quantity, price, total,
              sale_date, transaction_id)
             VALUES (?, ?, ?, ?, ?, CURDATE(), ?)`,
            [
                customerName,
                item.product.name,
                item.quantity,
                price,
                total,
                transactionId
            ]
        );

        if (transactionId === null) {
            transactionId = result.insertId;

            await connection.query(
                "UPDATE sales SET transaction_id = ? WHERE id = ?",
                [transactionId, transactionId]
            );
        }
    }

    for (const entry of productTotals.values()) {
        await connection.query(
            "UPDATE products SET quantity = quantity - ? WHERE id = ?",
            [entry.quantity, entry.product.id]
        );
    }

    return {
        transactionId,
        total: Number(grandTotal.toFixed(2)),
        productTotals
    };
}

// ==========================================
// BUYER SHOP PRODUCTS
// ==========================================

app.get("/api/shop/products", requireCustomer, async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT
                id,
                name,
                category,
                quantity,
                min_stock,
                price,
                image_url
            FROM products
            ORDER BY id ASC
        `);

        res.json(rows);

    } catch (error) {
        console.error("Shop products error:", error);

        res.status(500).json({
            message: "Failed to load shop products."
        });
    }
});

// ==========================================
// BUYER CHECKOUT
// ==========================================

app.post("/api/shop/checkout", requireCustomer, async (req, res) => {
    const items = req.body.items;

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({
            message: "Your cart is empty."
        });
    }

    let connection;
    let transactionStarted = false;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const customerId = req.session.user.customer_id;

        const [customers] = await connection.query(
            "SELECT id, name FROM customers WHERE id = ?",
            [customerId]
        );

        if (customers.length === 0) {
            const error = new Error("Customer account not found.");
            error.statusCode = 404;
            throw error;
        }

        const customerName = customers[0].name;

        const result = await recordSale(
            connection,
            customerName,
            items
        );

        await connection.query(
            "UPDATE sales SET customer_id = ? WHERE transaction_id = ?",
            [customerId, result.transactionId]
        );

        await connection.commit();
        transactionStarted = false;

        // Send low-stock alerts after successful checkout.
        for (const entry of result.productTotals.values()) {
            const oldQuantity = Number(entry.product.quantity);
            const newQuantity = oldQuantity - entry.quantity;
            const minimumStock = Number(entry.product.min_stock);

            if (
                oldQuantity > minimumStock &&
                newQuantity <= minimumStock
            ) {
                const product = {
                    name: entry.product.name,
                    quantity: newQuantity,
                    min_stock: minimumStock
                };

                await sendLowStockEmail(product);
                await saveLowStockNotification(product);
            }
        }

        res.status(201).json({
            message: "Order placed successfully!",
            transactionId: result.transactionId,
            total: result.total
        });

    } catch (error) {
        if (connection && transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                console.error("Rollback failed:", rollbackError);
            }
        }

        console.error("Checkout error:", error);

        res.status(error.statusCode || 500).json({
            message: error.message || "Checkout failed."
        });

    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// BUYER ORDER HISTORY
// ==========================================

app.get("/api/shop/orders", requireCustomer, async (req, res) => {
    try {
        const customerId = req.session.user.customer_id;

        const [orders] = await db.execute(
            `SELECT
                id,
                transaction_id,
                product_name,
                quantity,
                price,
                total,
                sale_date
             FROM sales
             WHERE customer_id = ?
             ORDER BY sale_date DESC, id DESC`,
            [customerId]
        );

        res.json(orders);

    } catch (error) {
        console.error("Order history error:", error);

        res.status(500).json({
            message: "Could not load your orders."
        });
    }
});

// ==========================================
// PAGE PROTECTION
// ==========================================

app.get("/", (req, res) => {
    res.redirect("/login.html");
});

app.get("/index.html", requireAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.get("/products.html", requireAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "products.html"));
});

app.get("/customers.html", requireAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "customers.html"));
});

app.get("/sales.html", requireAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "sales.html"));
});

app.get("/notifications.html", requireAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "notifications.html"));
});

app.get("/reports.html", requireAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "reports.html"));
});

app.get("/shop.html", requireCustomer, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "shop.html"));
});

// ==========================================
// STATIC FILES
// ==========================================

app.use(express.static(path.join(__dirname, "public")));

// ==========================================
// START SERVER
// ==========================================

const PORT = 3000;

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
