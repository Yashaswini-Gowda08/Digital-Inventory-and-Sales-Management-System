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
        if (connection) await connection.rollback();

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
// LOGOUT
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
            message: "Failed to delete product. It may be used in existing orders."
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
        console.error("Fetch customers error:", error);

        res.status(500).json({
            message: "Failed to fetch customers."
        });
    }
});

app.post("/api/customers", requireAdmin, async (req, res) => {
    try {
        const { name, phone, email, address } = req.body;

        if (!name || !String(name).trim()) {
            return res.status(400).json({
                message: "Customer name is required."
            });
        }

        const [result] = await db.query(
            `INSERT INTO customers (name, phone, email, address)
             VALUES (?, ?, ?, ?)`,
            [
                String(name).trim(),
                phone || null,
                email || null,
                address || null
            ]
        );

        res.status(201).json({
            message: "Customer added successfully!",
            id: result.insertId
        });

    } catch (error) {
        console.error("Add customer error:", error);

        res.status(500).json({
            message: "Failed to add customer."
        });
    }
});

app.put("/api/customers/:id", requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { name, phone, email, address } = req.body;

        if (!Number.isInteger(id) || id <= 0 || !name || !String(name).trim()) {
            return res.status(400).json({
                message: "Enter valid customer details."
            });
        }

        const [result] = await db.query(
            `UPDATE customers
             SET name = ?, phone = ?, email = ?, address = ?
             WHERE id = ?`,
            [
                String(name).trim(),
                phone || null,
                email || null,
                address || null,
                id
            ]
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
        console.error("Update customer error:", error);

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
        console.error("Delete customer error:", error);

        res.status(500).json({
            message: "Failed to delete customer. The customer may have existing orders."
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
// ADMIN STOCK NOTIFICATIONS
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
// BUYER SHOP PRODUCTS
// ==========================================

app.get("/api/shop/products", requireCustomer, async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT id, name, category, quantity, min_stock, price, image_url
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
// BUYER SUBMITS ONE COMPLETE ORDER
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
        const userId = req.session.user.id;

        const [customers] = await connection.query(
            "SELECT id FROM customers WHERE id = ? FOR UPDATE",
            [customerId]
        );

        if (!customers.length) {
            const error = new Error("Customer account not found.");
            error.statusCode = 404;
            throw error;
        }

        const quantities = new Map();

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

            quantities.set(
                productId,
                (quantities.get(productId) || 0) + quantity
            );
        }

        const orderItems = [];
        let totalAmount = 0;

        for (const [productId, quantity] of quantities) {
            const [products] = await connection.query(
                `SELECT id, name, quantity, price
                 FROM products
                 WHERE id = ?
                 FOR UPDATE`,
                [productId]
            );

            if (!products.length) {
                const error = new Error("A product no longer exists.");
                error.statusCode = 404;
                throw error;
            }

            const product = products[0];

            if (quantity > Number(product.quantity)) {
                const error = new Error(
                    `Insufficient stock for ${product.name}. Available: ${product.quantity}.`
                );
                error.statusCode = 400;
                throw error;
            }

            const unitPrice = Number(product.price);
            const lineTotal = Number((unitPrice * quantity).toFixed(2));

            totalAmount += lineTotal;

            orderItems.push({
                productId,
                name: product.name,
                quantity,
                unitPrice,
                lineTotal
            });
        }

        const [orderResult] = await connection.query(
            `INSERT INTO orders
             (user_id, customer_id, status, total_amount)
             VALUES (?, ?, 'Pending', ?)`,
            [
                userId,
                customerId,
                Number(totalAmount.toFixed(2))
            ]
        );

        const orderId = orderResult.insertId;

        for (const item of orderItems) {
            await connection.query(
                `INSERT INTO order_items
                 (order_id, product_id, product_name, quantity,
                  unit_price, line_total)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                    orderId,
                    item.productId,
                    item.name,
                    item.quantity,
                    item.unitPrice,
                    item.lineTotal
                ]
            );
        }

        await connection.commit();
        transactionStarted = false;

        res.status(201).json({
            message: "Order request submitted successfully. Waiting for admin approval.",
            orderId,
            total: Number(totalAmount.toFixed(2))
        });

    } catch (error) {
        if (connection && transactionStarted) {
            await connection.rollback();
        }

        console.error("Order submission error:", error);

        res.status(error.statusCode || 500).json({
            message: error.message || "Could not submit order."
        });

    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// ADMIN VIEW SHOP ORDER REQUESTS
// ==========================================

app.get("/api/admin/orders", requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT
                o.id AS order_id,
                o.status,
                o.rejection_reason,
                o.total_amount,
                o.created_at,
                c.name AS shop_name,
                oi.id AS item_id,
                oi.product_id,
                oi.product_name,
                oi.quantity,
                oi.unit_price,
                oi.line_total
            FROM orders o
            JOIN customers c ON c.id = o.customer_id
            LEFT JOIN order_items oi ON oi.order_id = o.id
            ORDER BY o.created_at DESC, o.id DESC, oi.id ASC
        `);

        const grouped = new Map();

        for (const row of rows) {
            if (!grouped.has(row.order_id)) {
                grouped.set(row.order_id, {
                    id: row.order_id,
                    shop_name: row.shop_name,
                    status: row.status,
                    rejection_reason: row.rejection_reason,
                    total_amount: Number(row.total_amount),
                    created_at: row.created_at,
                    items: []
                });
            }

            if (row.item_id) {
                grouped.get(row.order_id).items.push({
                    product_id: row.product_id,
                    product_name: row.product_name,
                    quantity: Number(row.quantity),
                    unit_price: Number(row.unit_price),
                    line_total: Number(row.line_total)
                });
            }
        }

        res.json(Array.from(grouped.values()));

    } catch (error) {
        console.error("Admin orders error:", error);

        res.status(500).json({
            message: "Could not load shop order requests."
        });
    }
});

// ==========================================
// ADMIN ACCEPT OR REJECT ORDER
// ==========================================

app.put("/api/admin/orders/:id", requireAdmin, async (req, res) => {
    const orderId = Number(req.params.id);
    const action = String(req.body.action || "").toLowerCase();
    const reason = String(req.body.reason || "").trim();

    if (
        !Number.isInteger(orderId) ||
        orderId <= 0 ||
        !["accept", "reject"].includes(action)
    ) {
        return res.status(400).json({
            message: "Invalid order action."
        });
    }

    if (action === "reject" && !reason) {
        return res.status(400).json({
            message: "Please enter a reason for rejection."
        });
    }

    let connection;
    let transactionStarted = false;
    const lowStockAlerts = [];

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [orders] = await connection.query(
            `SELECT id, customer_id, status
             FROM orders
             WHERE id = ?
             FOR UPDATE`,
            [orderId]
        );

        if (!orders.length) {
            const error = new Error("Order not found.");
            error.statusCode = 404;
            throw error;
        }

        const order = orders[0];

        if (order.status !== "Pending") {
            const error = new Error("This order has already been processed.");
            error.statusCode = 409;
            throw error;
        }

        if (action === "reject") {
            await connection.query(
                `UPDATE orders
                 SET status = 'Rejected', rejection_reason = ?
                 WHERE id = ?`,
                [reason, orderId]
            );

        } else {
            const [items] = await connection.query(
                `SELECT product_id, product_name, quantity,
                        unit_price, line_total
                 FROM order_items
                 WHERE order_id = ?
                 ORDER BY id ASC`,
                [orderId]
            );

            if (!items.length) {
                const error = new Error("This order has no products.");
                error.statusCode = 400;
                throw error;
            }

            const totals = new Map();

            for (const item of items) {
                const productId = Number(item.product_id);

                totals.set(
                    productId,
                    (totals.get(productId) || 0) + Number(item.quantity)
                );
            }

            const productRows = new Map();

            for (const [productId, quantity] of totals) {
                const [products] = await connection.query(
                    `SELECT id, name, quantity, min_stock
                     FROM products
                     WHERE id = ?
                     FOR UPDATE`,
                    [productId]
                );

                if (
                    !products.length ||
                    Number(products[0].quantity) < quantity
                ) {
                    const error = new Error(
                        `Insufficient current stock for ${products[0]?.name || "a product"}.`
                    );
                    error.statusCode = 400;
                    throw error;
                }

                productRows.set(productId, products[0]);
            }

            // Reduce stock only once, when Admin accepts.
            for (const [productId, quantity] of totals) {
                const product = productRows.get(productId);
                const newQuantity = Number(product.quantity) - quantity;

                await connection.query(
                    "UPDATE products SET quantity = ? WHERE id = ?",
                    [newQuantity, productId]
                );

                const minimum = Number(product.min_stock || 0);

                if (
                    Number(product.quantity) > minimum &&
                    newQuantity <= minimum
                ) {
                    lowStockAlerts.push({
                        name: product.name,
                        quantity: newQuantity,
                        min_stock: minimum
                    });
                }
            }

            const [customerRows] = await connection.query(
                "SELECT name FROM customers WHERE id = ?",
                [order.customer_id]
            );

            const customerName = customerRows[0]?.name || "Shop";

            let transactionId = null;

            for (const item of items) {
                const [saleResult] = await connection.query(
                    `INSERT INTO sales
                     (customer_name, product_name, quantity, price,
                      total, sale_date, transaction_id, customer_id)
                     VALUES (?, ?, ?, ?, ?, CURDATE(), ?, ?)`,
                    [
                        customerName,
                        item.product_name,
                        item.quantity,
                        item.unit_price,
                        item.line_total,
                        transactionId,
                        order.customer_id
                    ]
                );

                if (transactionId === null) {
                    transactionId = saleResult.insertId;

                    await connection.query(
                        "UPDATE sales SET transaction_id = ? WHERE id = ?",
                        [transactionId, transactionId]
                    );
                }
            }

            await connection.query(
                `UPDATE orders
                 SET status = 'Accepted', rejection_reason = NULL
                 WHERE id = ?`,
                [orderId]
            );
        }

        await connection.commit();
        transactionStarted = false;

        for (const product of lowStockAlerts) {
            await sendLowStockEmail(product);
            await saveLowStockNotification(product);
        }

        res.json({
            message: action === "accept"
                ? "Order accepted and stock updated."
                : "Order rejected."
        });

    } catch (error) {
        if (connection && transactionStarted) {
            await connection.rollback();
        }

        console.error("Order decision error:", error);

        res.status(error.statusCode || 500).json({
            message: error.message || "Could not update order."
        });

    } finally {
        if (connection) connection.release();
    }
});

// ==========================================
// REPORT: QUANTITY SUPPLIED TO EACH SHOP
// ==========================================

app.get("/api/reports/shop-quantities", requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT
                customer_name AS shop_name,
                SUM(quantity) AS total_quantity
            FROM sales
            WHERE customer_id IS NOT NULL
            GROUP BY customer_id, customer_name
            ORDER BY total_quantity DESC
        `);

        res.json(rows.map(row => ({
            shop_name: row.shop_name,
            total_quantity: Number(row.total_quantity)
        })));

    } catch (error) {
        console.error("Shop quantity report error:", error);

        res.status(500).json({
            message: "Could not load shop quantity report."
        });
    }
});

// ==========================================
// BUYER ORDER HISTORY
// ==========================================

app.get("/api/shop/orders", requireCustomer, async (req, res) => {
    try {
        const customerId = req.session.user.customer_id;
        const userId = req.session.user.id;

        const [rows] = await db.query(`
            SELECT
                o.id AS order_id,
                o.status,
                o.rejection_reason,
                o.total_amount,
                o.created_at,
                oi.product_name,
                oi.quantity,
                oi.unit_price,
                oi.line_total
            FROM orders o
            LEFT JOIN order_items oi ON oi.order_id = o.id
            WHERE o.customer_id = ? AND o.user_id = ?
            ORDER BY o.created_at DESC, o.id DESC, oi.id ASC
        `, [customerId, userId]);

        const grouped = new Map();

        for (const row of rows) {
            if (!grouped.has(row.order_id)) {
                grouped.set(row.order_id, {
                    order_id: row.order_id,
                    status: row.status,
                    rejection_reason: row.rejection_reason,
                    total_amount: Number(row.total_amount),
                    created_at: row.created_at,
                    items: []
                });
            }

            if (row.product_name) {
                grouped.get(row.order_id).items.push({
                    product_name: row.product_name,
                    quantity: Number(row.quantity),
                    unit_price: Number(row.unit_price),
                    line_total: Number(row.line_total)
                });
            }
        }

        res.json(Array.from(grouped.values()));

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
app.get("/my-orders.html", requireCustomer, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "my-orders.html"));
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