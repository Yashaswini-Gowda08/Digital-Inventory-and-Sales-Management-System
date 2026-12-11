
// ==========================================
// DIGITAL INVENTORY AND SALES MANAGEMENT
// Shared JavaScript for all six pages
// ==========================================

let products = [];
let customers = [];
let sales = [];
let notifications = [];

let editingProduct = null;
let editingCustomerIndex = null;

let salesChart = null;
let productChart = null;

// Product images are stored separately in browser storage.
// MySQL remains the main source for product details.
let productImages = {};

try {
    productImages = JSON.parse(
        localStorage.getItem("productImages")
    ) || {};
} catch (error) {
    productImages = {};
}

// ==========================================
// COMMON FUNCTIONS
// ==========================================

function saveData() {
    localStorage.setItem(
        "productImages",
        JSON.stringify(productImages)
    );
}

async function fetchData(url) {
    const response = await fetch(url);

    if (!response.ok) {
        throw new Error("Failed to load " + url);
    }

    return response.json();
}

function normalizeProduct(product) {
    return {
        id: product.id,
        name: product.name,
        price: Number(product.price),
        quantity: Number(product.quantity),
        minStock: Number(
            product.minStock ?? product.min_stock ?? 0
        ),
        image: product.image || productImages[product.name] || ""
    };
}

function normalizeSale(sale) {
    return {
        saleId: sale.saleId ?? sale.id,
        transactionId: sale.transactionId ?? sale.transaction_id,
        customer: sale.customer ?? sale.customer_name,
        product: sale.product ?? sale.product_name,
        quantity: Number(sale.quantity),
        price: Number(sale.price),
        total: Number(sale.total),
        date: sale.date ?? sale.sale_date
    };
}

function formatCurrency(amount) {
    return "₹" + Number(amount || 0).toFixed(2);
}

// Parse API dates: DD/MM/YYYY or YYYY-MM-DD
function getSaleDate(dateValue) {
    if (!dateValue) return null;

    const value = String(dateValue);

    let match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);

    if (match) {
        return new Date(
            Number(match[1]),
            Number(match[2]) - 1,
            Number(match[3])
        );
    }

    match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);

    if (match) {
        return new Date(
            Number(match[3]),
            Number(match[2]) - 1,
            Number(match[1])
        );
    }

    const parsed = new Date(value);

    return isNaN(parsed.getTime()) ? null : parsed;
}

function getTodayDate() {
    const today = new Date();

    return new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate()
    );
}

// ==========================================
// LOAD DATABASE DATA
// ==========================================

async function loadProductsFromDatabase() {
    const data = await fetchData("/api/products");

    products = data.map(normalizeProduct);

    return products;
}

async function loadCustomersFromDatabase() {
    customers = await fetchData("/api/customers");

    return customers;
}

async function loadSalesFromDatabase() {
    const data = await fetchData("/api/sales");

    sales = data.map(normalizeSale);

    return sales;
}

async function loadNotificationsFromDatabase() {
    notifications = await fetchData("/api/notifications");

    return notifications;
}

// ==========================================
// DASHBOARD
// ==========================================

async function updateDashboard() {
    try {
        const [productData, customerData, salesData, notificationData] =
            await Promise.all([
                fetchData("/api/products"),
                fetchData("/api/customers"),
                fetchData("/api/sales"),
                fetchData("/api/notifications")
            ]);

        products = productData.map(normalizeProduct);
        customers = customerData;
        sales = salesData.map(normalizeSale);
        notifications = notificationData;

        document.getElementById("dashboardProducts").textContent =
            products.length;

        document.getElementById("dashboardCustomers").textContent =
            customers.length;

        const today = getTodayDate();

        const todaySales = sales.filter(sale => {
            const saleDate = getSaleDate(sale.date);

            return saleDate &&
                saleDate.getTime() === today.getTime();
        });

        const todayTotal = todaySales.reduce(
            (sum, sale) => sum + sale.total,
            0
        );

        document.getElementById("dashboardSales").textContent =
            formatCurrency(todayTotal);

        const lowStockProducts = products.filter(
            product => product.quantity <= product.minStock
        );

        document.getElementById("dashboardLowStock").textContent =
            lowStockProducts.length;

        document.getElementById("dashboardNotifications").textContent =
            notifications.filter(
                notification => notification.status === "Pending"
            ).length;

    } catch (error) {
        console.error("Dashboard loading error:", error);
    }
}

// ==========================================
// PRODUCTS PAGE
// ==========================================

function displayProducts() {
    const productGrid = document.getElementById("productGrid");

    if (!productGrid) return;

    productGrid.innerHTML = "";

    if (products.length === 0) {
        productGrid.textContent = "No products available.";
        return;
    }

    const productImagesByName = {
        "Notebook": "https://images.unsplash.com/photo-1531346878377-a5be20888e57?w=300",
        "Pen": "https://images.unsplash.com/photo-1583485088034-697b5bc54ccd?w=300",
        "Eraser": "https://assets.grandandtoy.com/graphics/1500x1500/27/279416.jpg",
        "Sharpener": "https://static-01.daraz.pk/p/65458bc03896e157446bac82874402ba.jpg",
        "School Bag": "https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=300",
        "Water Bottle": "https://images.unsplash.com/photo-1602143407151-7111542de6e8?w=300",
        "Geometry Box": "https://www.navneetstore.com/cdn/shop/files/All_products_1.png?format=pjpg&v=1750074120&width=1000",
        "Glue Stick": "https://static.wixstatic.com/media/59195a_54ee32e0f844427cb40fa3fe13cb0d33~mv2.png/v1/fill/w_1200%2Ch_1200%2Cal_c%2Cq_90%2Cenc_avif%2Cquality_auto/59195a_54ee32e0f844427cb40fa3fe13cb0d33~mv2.png",
        "A4 Paper Pack": "https://murukali.com/cdn/shop/files/Double-A-paper-A4-Ream-murukali-com-3793_2044x2044.jpg?v=1744977133",
        "Crayons": "https://zartart.com.au/cdn/shop/files/CRZ551_2.jpg?v=1738022208&width=1500",
        "Drawing Book": "https://action.com/hostedassets/CMSArticleImages/63/31/2576939_8714333002939-110_02_20230720153306.png?quality=75&width=1200",
        "Pencil": "images/pencil.jpg",
        "Stapler": "images/stapler.jpg",
        "Marker": "images/marker.jpg",
        "Highlighter": "images/highlighter.jpg",
        "File Folder": "images/file-folder.jpg",
        "Scissors": "images/scissors.jpg",
        "Calculator": "images/calculator.jpg",
        "Sticky Notes": "images/sticky-notes.jpg",
        "Ruler": "images/ruler.jpg"
    };

    products.forEach((product, index) => {
        const status =
            product.quantity <= product.minStock
                ? "Low Stock"
                : "Available";

        const image =
            product.image ||
            productImages[product.name] ||
            productImagesByName[product.name] ||
            "https://placehold.co/300x200?text=Product";

        const card = document.createElement("div");

        card.className = "product-card";

        const img = document.createElement("img");
        img.src = image;
        img.alt = product.name;
        img.className = "product-picture";

        const name = document.createElement("h3");
        name.textContent = product.name;

        const price = document.createElement("p");
        price.textContent = "Price: " + formatCurrency(product.price);

        const quantity = document.createElement("p");
        quantity.textContent = "Quantity: " + product.quantity;

        const statusText = document.createElement("p");
        statusText.textContent = status;
        statusText.className =
            status === "Low Stock" ? "low" : "available";

        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.textContent = "Edit";
        editButton.addEventListener("click", () => editProduct(index));

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.textContent = "Delete";
        deleteButton.addEventListener("click", () => deleteProduct(index));

        card.append(
            img,
            name,
            price,
            quantity,
            statusText,
            editButton,
            deleteButton
        );

        productGrid.appendChild(card);
    });
}

function initializeProductPage() {
    const form = document.getElementById("productForm");

    if (!form) return;

    const imageInput = document.getElementById("productImage");
    const previewImage = document.getElementById("previewImage");

    let selectedImage = "";

    imageInput.addEventListener("change", function () {
        const file = this.files[0];

        if (!file) return;

        if (!file.type.startsWith("image/")) {
            alert("Please select an image file.");
            this.value = "";
            return;
        }

        const reader = new FileReader();

        reader.onload = function (event) {
            selectedImage = event.target.result;

            previewImage.src = selectedImage;
            previewImage.style.display = "block";
        };

        reader.readAsDataURL(file);
    });

    form.addEventListener("submit", async function (event) {
        event.preventDefault();

        const name = document.getElementById("productName").value.trim();
        const price = Number(document.getElementById("price").value);
        const quantity = Number(document.getElementById("quantity").value);
        const minStock = Number(document.getElementById("minStock").value);

        if (!name || price <= 0 || quantity < 0 || minStock < 0) {
            alert("Please enter valid product details.");
            return;
        }

        try {
            const response = await fetch("/api/products", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    name,
                    price,
                    quantity,
                    minStock
                })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || "Could not add product.");
            }

            if (selectedImage) {
                productImages[name] = selectedImage;
                saveData();
            }

            await loadProductsFromDatabase();
            displayProducts();

            form.reset();

            selectedImage = "";
            previewImage.src = "";
            previewImage.style.display = "none";

            alert("Product added successfully!");

        } catch (error) {
            console.error(error);
            alert(error.message || "Could not save product.");
        }
    });

    displayProducts();
}

function editProduct(index) {
    editingProduct = products[index];

    document.getElementById("editName").value =
        editingProduct.name;

    document.getElementById("editPrice").value =
        editingProduct.price;

    document.getElementById("editQuantity").value =
        editingProduct.quantity;

    document.getElementById("editMinStock").value =
        editingProduct.minStock;

    document.getElementById("editForm").style.display = "block";
}

async function updateProduct() {
    if (!editingProduct) return;

    const priceValue = document.getElementById("editPrice").value;
    const quantityValue = document.getElementById("editQuantity").value;
    const minStockValue = document.getElementById("editMinStock").value;

    const price = Number(priceValue);
    const quantity = Number(quantityValue);
    const minStock = Number(minStockValue);

    if (
        priceValue === "" ||
        quantityValue === "" ||
        minStockValue === "" ||
        price <= 0 ||
        quantity < 0 ||
        minStock < 0
    ) {
        alert("Please enter valid values.");
        return;
    }

    try {
        const response = await fetch(
            `/api/products/${editingProduct.id}`,
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    name: editingProduct.name,
                    price,
                    quantity,
                    minStock
                })
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.message || "Update failed.");
        }

        await loadProductsFromDatabase();
        displayProducts();

        cancelEdit();

        alert("Product updated successfully!");

    } catch (error) {
        console.error(error);
        alert(error.message || "Could not update product.");
    }
}

function cancelEdit() {
    const editForm = document.getElementById("editForm");

    if (editForm) {
        editForm.style.display = "none";
    }

    editingProduct = null;
}

async function deleteProduct(index) {
    if (!confirm("Do you want to delete this product?")) return;

    const product = products[index];

    try {
        const response = await fetch(
            `/api/products/${product.id}`,
            { method: "DELETE" }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.message || "Delete failed.");
        }

        delete productImages[product.name];
        saveData();

        await loadProductsFromDatabase();
        displayProducts();

        alert("Product deleted successfully!");

    } catch (error) {
        console.error(error);
        alert(error.message || "Could not delete product.");
    }
}

// Keep these functions available for the existing product HTML buttons.
window.updateProduct = updateProduct;
window.cancelEdit = cancelEdit;

// ==========================================
// CUSTOMERS PAGE
// ==========================================

function displayCustomers() {
    const table = document.getElementById("customerTable");

    if (!table) return;

    table.innerHTML = "";

    customers.forEach((customer, index) => {
        const row = table.insertRow();

        row.insertCell().textContent = customer.id ?? "";
        row.insertCell().textContent = customer.name;
        row.insertCell().textContent = customer.phone;

        const actionCell = row.insertCell();

        const editButton = document.createElement("button");
        editButton.textContent = "Edit";
        editButton.type = "button";
        editButton.addEventListener("click", () => editCustomer(index));

        const deleteButton = document.createElement("button");
        deleteButton.textContent = "Delete";
        deleteButton.type = "button";
        deleteButton.addEventListener("click", () => deleteCustomer(index));

        actionCell.append(editButton, deleteButton);
    });
}

function initializeCustomerPage() {
    const form = document.getElementById("customerForm");

    if (!form) return;

    form.addEventListener("submit", async function (event) {
        event.preventDefault();

        const name = document.getElementById("customerName").value.trim();
        const phone = document.getElementById("phone").value.trim();

        if (!name || !/^\d{10}$/.test(phone)) {
            alert("Enter a valid name and 10-digit phone number.");
            return;
        }

        try {
            const response = await fetch("/api/customers", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ name, phone })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || "Could not add customer.");
            }

            await loadCustomersFromDatabase();
            displayCustomers();

            form.reset();

            alert("Customer added successfully!");

        } catch (error) {
            console.error(error);
            alert(error.message || "Could not save customer.");
        }
    });

    const editForm = document.getElementById("editCustomerForm");

    if (editForm) {
        editForm.addEventListener("submit", async function (event) {
            event.preventDefault();
            await updateCustomer();
        });
    }

    displayCustomers();
}

function editCustomer(index) {
    editingCustomerIndex = index;

    const customer = customers[index];

    document.getElementById("editCustomerName").value =
        customer.name;

    document.getElementById("editCustomerPhone").value =
        customer.phone;

    document.getElementById("editCustomerForm").style.display = "block";
}

async function updateCustomer() {
    if (editingCustomerIndex === null) return;

    const customer = customers[editingCustomerIndex];

    const name = document.getElementById("editCustomerName").value.trim();
    const phone = document.getElementById("editCustomerPhone").value.trim();

    if (!name || !/^\d{10}$/.test(phone)) {
        alert("Enter a valid name and 10-digit phone number.");
        return;
    }

    try {
        const response = await fetch(
            `/api/customers/${customer.id}`,
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ name, phone })
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.message || "Update failed.");
        }

        await loadCustomersFromDatabase();
        displayCustomers();

        cancelCustomerEdit();

        alert("Customer updated successfully!");

    } catch (error) {
        console.error(error);
        alert(error.message || "Could not update customer.");
    }
}

async function deleteCustomer(index) {
    if (!confirm("Do you want to delete this customer?")) return;

    const customer = customers[index];

    try {
        const response = await fetch(
            `/api/customers/${customer.id}`,
            { method: "DELETE" }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.message || "Delete failed.");
        }

        await loadCustomersFromDatabase();
        displayCustomers();

        alert("Customer deleted successfully!");

    } catch (error) {
        console.error(error);
        alert(error.message || "Could not delete customer.");
    }
}

function cancelCustomerEdit() {
    const editForm = document.getElementById("editCustomerForm");

    if (editForm) {
        editForm.style.display = "none";
    }

    editingCustomerIndex = null;
}

window.editCustomer = editCustomer;
window.updateCustomer = updateCustomer;
window.deleteCustomer = deleteCustomer;
window.cancelCustomerEdit = cancelCustomerEdit;

// ==========================================
// SALES PAGE
// ==========================================

let salesPageProducts = [];

async function loadCustomersForSales() {
    const dropdown = document.getElementById("customer");

    if (!dropdown) return;

    const data = await fetchData("/api/customers");

    dropdown.innerHTML = '<option value="">Select Customer</option>';

    data.forEach(customer => {
        const option = document.createElement("option");

        option.value = customer.name;
        option.textContent = customer.name;

        dropdown.appendChild(option);
    });
}

async function loadProductsForSales() {
    salesPageProducts = await fetchData("/api/products");
    salesPageProducts = salesPageProducts.map(normalizeProduct);
}

function addProductRow() {
    const productRows = document.getElementById("productRows");

    if (!productRows) return;

    const row = document.createElement("div");

    row.className = "sale-product-row";
    row.style.marginBottom = "20px";
    row.style.padding = "12px";
    row.style.border = "1px solid #ccc";
    row.style.borderRadius = "8px";

    row.innerHTML = `
        <label>Product Name</label><br>
        <select class="sale-product" required>
            <option value="">Select Product</option>
        </select>

        <br><br>

        <label>Quantity</label><br>
        <input type="number" class="sale-quantity"
            min="1" placeholder="Quantity" required>

        <br><br>

        <label>Price per Item (₹)</label><br>
        <input type="number" class="sale-price" readonly>

        <br><br>

        <label>Product Total (₹)</label><br>
        <input type="text" class="sale-total"
            value="₹0.00" readonly>

        <br><br>

        <button type="button" class="remove-product">
            Remove Product
        </button>
    `;

    const dropdown = row.querySelector(".sale-product");
    const quantityInput = row.querySelector(".sale-quantity");
    const priceInput = row.querySelector(".sale-price");

    salesPageProducts.forEach(product => {
        const option = document.createElement("option");

        option.value = product.name;

        option.textContent =
            product.name + " (Stock: " + product.quantity + ")";

        if (product.quantity <= 0) {
            option.disabled = true;
            option.textContent += " - Out of Stock";
        }

        dropdown.appendChild(option);
    });

    dropdown.addEventListener("change", () => {
        const selectedProduct = salesPageProducts.find(
            product => product.name === dropdown.value
        );

        priceInput.value = selectedProduct
            ? selectedProduct.price
            : "";

        calculateRowTotal(row);
    });

    quantityInput.addEventListener("input", () => {
        calculateRowTotal(row);
    });

    row.querySelector(".remove-product").addEventListener("click", () => {
        if (productRows.children.length > 1) {
            row.remove();
            calculateGrandTotal();
        } else {
            alert("At least one product is required.");
        }
    });

    productRows.appendChild(row);
}

function calculateRowTotal(row) {
    const quantity = Number(
        row.querySelector(".sale-quantity").value
    );

    const price = Number(
        row.querySelector(".sale-price").value
    );

    const totalInput = row.querySelector(".sale-total");

    totalInput.value =
        quantity > 0 && price > 0
            ? formatCurrency(quantity * price)
            : "₹0.00";

    calculateGrandTotal();
}

function calculateGrandTotal() {
    const grandTotalInput = document.getElementById("grandTotal");

    if (!grandTotalInput) return;

    let total = 0;

    document.querySelectorAll(".sale-product-row").forEach(row => {
        const quantity = Number(
            row.querySelector(".sale-quantity").value
        );

        const price = Number(
            row.querySelector(".sale-price").value
        );

        if (quantity > 0 && price > 0) {
            total += quantity * price;
        }
    });

    grandTotalInput.value = formatCurrency(total);
}

function displaySalesPageRecords(records) {
    const table = document.getElementById("salesTable");

    if (!table) return;

    table.innerHTML = "";

    records.forEach(sale => {
        const row = table.insertRow();

        const values = [
            sale.saleId,
            sale.transactionId ?? sale.saleId,
            sale.customer,
            sale.product,
            sale.quantity,
            formatCurrency(sale.total),
            sale.date
        ];

        values.forEach(value => {
            row.insertCell().textContent = value ?? "";
        });
    });
}

async function loadSalesPageHistory() {
    await loadSalesFromDatabase();
    displaySalesPageRecords(sales);
}

function initializeSalesPage() {
    const form = document.getElementById("salesForm");

    if (!form) return;

    const addButton = document.getElementById("addProductButton");
    const productRows = document.getElementById("productRows");

    addButton.addEventListener("click", addProductRow);

    form.addEventListener("submit", async function (event) {
        event.preventDefault();

        const customer = document.getElementById("customer").value;

        const rows = document.querySelectorAll(".sale-product-row");

        const items = [];

        for (const row of rows) {
            const productName = row.querySelector(".sale-product").value;

            const quantity = Number(
                row.querySelector(".sale-quantity").value
            );

            const selectedProduct = salesPageProducts.find(
                product => product.name === productName
            );

            if (
                !selectedProduct ||
                !Number.isInteger(quantity) ||
                quantity <= 0
            ) {
                alert("Please enter valid product details.");
                return;
            }

            if (quantity > selectedProduct.quantity) {
                alert("Insufficient stock for " + selectedProduct.name);
                return;
            }

            items.push({
                product: productName,
                quantity
            });
        }

        if (!customer || items.length === 0) {
            alert("Please select a customer and products.");
            return;
        }

        try {
            const response = await fetch("/api/sales", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    customer,
                    items
                })
            });

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.message || "Could not record sale.");
            }

            alert(
                "Sale recorded successfully!\n" +
                "Transaction ID: " + result.transactionId +
                "\nGrand Total: " + formatCurrency(result.total)
            );

            form.reset();
            productRows.innerHTML = "";

            await loadProductsForSales();
            addProductRow();

            await loadSalesPageHistory();

        } catch (error) {
            console.error(error);
            alert(error.message || "Could not record sale.");
        }
    });

    async function initialize() {
        try {
            await loadProductsForSales();
            await loadCustomersForSales();

            addProductRow();

            await loadSalesPageHistory();

        } catch (error) {
            console.error("Sales page loading error:", error);
            alert("Could not load sales page data.");
        }
    }

    initialize();
}

// ==========================================
// NOTIFICATIONS PAGE
// ==========================================

async function displayNotifications() {
    const table = document.getElementById("lowStockTable");

    if (!table) return;

    try {
        const [notificationData, productData] = await Promise.all([
            fetchData("/api/notifications"),
            fetchData("/api/products")
        ]);

        notifications = notificationData;

        products = productData.map(normalizeProduct);

        const lowStockProducts = products.filter(
            product => product.quantity <= product.minStock
        );

        // Available Items means products with stock above zero.
        const availableProducts = products.filter(
            product => product.quantity > 0
        );

        document.getElementById("lowCount").textContent =
            lowStockProducts.length;

        document.getElementById("availableCount").textContent =
            availableProducts.length;

        table.innerHTML = "";

        if (notifications.length === 0) {
            const row = table.insertRow();
            const cell = row.insertCell();

            cell.colSpan = 4;
            cell.textContent = "No notifications available!";

            return;
        }

        notifications.forEach(notification => {
            const row = table.insertRow();

            row.insertCell().textContent =
                notification.product_name;

            row.insertCell().textContent =
                notification.message;

            row.insertCell().textContent =
                new Date(notification.created_at).toLocaleString();

            const statusCell = row.insertCell();

            statusCell.appendChild(
                document.createTextNode(notification.status + " ")
            );

            if (notification.status === "Pending") {
                const button = document.createElement("button");

                button.textContent = "Mark as Read";
                button.type = "button";

                button.addEventListener("click", async () => {
                    try {
                        const response = await fetch(
                            `/api/notifications/${notification.id}`,
                            { method: "PUT" }
                        );

                        if (!response.ok) {
                            throw new Error("Failed to update notification.");
                        }

                        await displayNotifications();

                    } catch (error) {
                        console.error(error);
                        alert("Could not update notification status.");
                    }
                });

                statusCell.appendChild(button);
            }
        });

    } catch (error) {
        console.error("Notification loading error:", error);
        alert("Could not load notifications from database.");
    }
}

// ==========================================
// REPORTS PAGE
// ==========================================

function generateSalesReport() {
    const periodElement = document.getElementById("reportPeriod");

    if (!periodElement) return;

    const period = periodElement.value;

    const today = getTodayDate();

    let startDate = new Date(today);
    let endDate = new Date(today);

    if (period === "week") {
        startDate.setDate(today.getDate() - 6);
    } else if (period === "month") {
        startDate.setMonth(today.getMonth() - 1);
    } else if (period === "custom") {
        const startValue = document.getElementById("startDate").value;
        const endValue = document.getElementById("endDate").value;

        if (!startValue || !endValue) {
            alert("Please select both dates.");
            return;
        }

        startDate = new Date(startValue + "T00:00:00");
        endDate = new Date(endValue + "T23:59:59");

        if (startDate > endDate) {
            alert("Start date cannot be after end date.");
            return;
        }
    }

    const filteredSales = sales.filter(sale => {
        const date = getSaleDate(sale.date);

        return date && date >= startDate && date <= endDate;
    });

    const totalRevenue = filteredSales.reduce(
        (sum, sale) => sum + sale.total,
        0
    );

    const transactionIds = new Set(
        filteredSales.map(sale =>
            sale.transactionId ?? sale.saleId
        )
    );

    const totalTransactions = transactionIds.size;

    const totalProductsSold = filteredSales.reduce(
        (sum, sale) => sum + sale.quantity,
        0
    );

    document.getElementById("totalSales").textContent =
        formatCurrency(totalRevenue);

    document.getElementById("totalTransactions").textContent =
        totalTransactions;

    document.getElementById("productsSold").textContent =
        totalProductsSold;

    // Sales history table
    const table = document.getElementById("reportTable");

    table.innerHTML = "";

    filteredSales.forEach(sale => {
        const row = table.insertRow();

        const values = [
            sale.saleId,
            sale.customer,
            sale.product,
            sale.quantity,
            formatCurrency(sale.total),
            sale.date
        ];

        values.forEach(value => {
            row.insertCell().textContent = value ?? "";
        });
    });

    // Product-wise quantities
    const productTotals = {};

    filteredSales.forEach(sale => {
        productTotals[sale.product] =
            (productTotals[sale.product] || 0) + sale.quantity;
    });

    const productNames = Object.keys(productTotals);
    const productQuantities = Object.values(productTotals);

    // Daily sales totals
    const dailyTotals = {};

    filteredSales.forEach(sale => {
        const date = getSaleDate(sale.date);

        if (!date) return;

        const key =
            date.getFullYear() + "-" +
            String(date.getMonth() + 1).padStart(2, "0") + "-" +
            String(date.getDate()).padStart(2, "0");

        dailyTotals[key] =
            (dailyTotals[key] || 0) + sale.total;
    });

    const dailyLabels = Object.keys(dailyTotals).sort();

    const dailyValues = dailyLabels.map(
        date => dailyTotals[date]
    );

    // Destroy previous charts before creating new ones
    if (salesChart) {
        salesChart.destroy();
    }

    if (productChart) {
        productChart.destroy();
    }

    if (typeof Chart !== "undefined") {
        salesChart = new Chart(
            document.getElementById("salesChart"),
            {
                type: "bar",
                data: {
                    labels: dailyLabels,
                    datasets: [{
                        label: "Daily Sales (₹)",
                        data: dailyValues,
                        backgroundColor: "#C77DFF",
                        borderColor: "#7B2CBF",
                        borderWidth: 1
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                        y: {
                            beginAtZero: true
                        }
                    }
                }
            }
        );

productChart = new Chart(
    document.getElementById("productChart"),
    {
        type: "doughnut",
        data: {
            labels: productNames,
            datasets: [{
                data: productQuantities,
                backgroundColor: [
                    "#C77DFF",
                    "#B388EB",
                    "#9D4EDD",
                    "#7B2CBF",
                    "#E0AAFF",
                    "#D0A2F7",
                    "#A06CD5",
                    "#E7C6FF"
                ],
                borderColor: "#FFFFFF",
                borderWidth: 3,
                hoverOffset: 8
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: "60%",
            plugins: {
                legend: {
                    display: true,
                    position: "bottom"
                }
            }
        }
    }
);
}


    // Overall summary
    const summary = document.getElementById("salesSummary");

    if (filteredSales.length === 0) {
        summary.textContent =
            "No sales found for the selected period.";
    } else {
        const bestProduct = Object.entries(productTotals)
            .sort((a, b) => b[1] - a[1])[0];

        summary.textContent =
            "Total revenue: " + formatCurrency(totalRevenue) +
            ". Total transactions: " + totalTransactions +
            ". Total products sold: " + totalProductsSold +
            ". Best-selling product: " + bestProduct[0] +
            " (" + bestProduct[1] + " units).";
    }
}

function initializeReportsPage() {
    const periodElement = document.getElementById("reportPeriod");

    if (!periodElement) return;

    const customDates = document.getElementById("customDates");

    periodElement.addEventListener("change", () => {
        customDates.style.display =
            periodElement.value === "custom" ? "block" : "none";

        if (periodElement.value !== "custom") {
            generateSalesReport();
        }
    });

    loadSalesFromDatabase()
        .then(() => generateSalesReport())
        .catch(error => {
            console.error("Reports loading error:", error);
            alert("Could not load sales reports.");
        });
}

window.generateSalesReport = generateSalesReport;


// ==========================================
// PAGE INITIALIZATION
// ==========================================

document.addEventListener("DOMContentLoaded", async function () {

    // Dashboard
    if (document.getElementById("dashboardProducts")) {
        updateDashboard();
    }

    // Products
    if (document.getElementById("productGrid")) {
        try {
            await loadProductsFromDatabase();
            initializeProductPage();
        } catch (error) {
            console.error(error);
            alert("Could not load products from database.");
        }
    }

    // Customers
    if (document.getElementById("customerTable")) {
        try {
            await loadCustomersFromDatabase();
            initializeCustomerPage();
        } catch (error) {
            console.error(error);
            alert("Could not load customers from database.");
        }
    }

    // Sales
    if (document.getElementById("salesForm")) {
        initializeSalesPage();
    }

    // Notifications
    if (document.getElementById("lowStockTable")) {
        displayNotifications();
    }

    // Reports
    if (document.getElementById("reportPeriod")) {
        initializeReportsPage();
    }
});

// Refresh dashboard when returning to the tab.
window.addEventListener("focus", function () {
    if (document.getElementById("dashboardProducts")) {
        updateDashboard();
    }
});
