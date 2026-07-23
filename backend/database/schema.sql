-- ============================================================
--  QR Food Ordering System — Complete Database Setup
--  Run this entire file in MySQL Workbench once.
--  Safe to re-run: uses IF NOT EXISTS everywhere.
-- ============================================================

CREATE DATABASE IF NOT EXISTS qr_food_ordering
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci;

USE qr_food_ordering;

-- ── 1. Restaurants ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS restaurants (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(255) NOT NULL,
    logo_path   VARCHAR(255) DEFAULT NULL,
    plan        VARCHAR(50)  DEFAULT 'starter',
    status      VARCHAR(50)  DEFAULT 'active',
    created_at  TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);

-- ── 2. Users (admins & superadmin) ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    restaurant_id INT          NOT NULL,
    name          VARCHAR(255) NOT NULL,
    email         VARCHAR(255) NOT NULL,
    password      VARCHAR(255) NOT NULL,
    role          ENUM('admin','superadmin') DEFAULT 'admin',
    created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY unique_email (email)
);

-- ── 3. Tables (dining tables with QR codes) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS `tables` (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    restaurant_id INT          NOT NULL,
    table_number  VARCHAR(100) NOT NULL,
    created_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);

-- ── 4. Categories ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS categories (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    restaurant_id INT          NOT NULL,
    name          VARCHAR(255) NOT NULL,
    display_order INT          DEFAULT 0,
    created_at    TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
);

-- ── 5. Menu Items ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS menu_items (
    id             INT AUTO_INCREMENT PRIMARY KEY,
    restaurant_id  INT              NOT NULL,
    category_id    INT              DEFAULT NULL,
    name           VARCHAR(255)     NOT NULL,
    description    TEXT             DEFAULT NULL,
    price          DECIMAL(10,2)    NOT NULL,
    image_url      VARCHAR(255)     DEFAULT '',
    is_available   TINYINT(1)       DEFAULT 1,
    stock_quantity INT              DEFAULT NULL COMMENT 'NULL = unlimited',
    stock_status   ENUM('in_stock','low_stock','out_of_stock') DEFAULT 'in_stock',
    modifiers      JSON             DEFAULT NULL,
    created_at     TIMESTAMP        DEFAULT CURRENT_TIMESTAMP
);

-- ── 6. Orders ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS orders (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    restaurant_id   INT           NOT NULL,
    table_id        INT           NOT NULL,
    payment_method  VARCHAR(50)   DEFAULT 'cod',
    total_amount    DECIMAL(10,2) NOT NULL,
    notes           TEXT,
    status          ENUM('pending','preparing','ready','served','cancelled') DEFAULT 'pending',
    payment_status  VARCHAR(20)   DEFAULT 'pending',
    coupon_code     VARCHAR(50)   DEFAULT NULL,
    discount_amount DECIMAL(10,2) DEFAULT 0.00,
    customer_email  VARCHAR(255)  DEFAULT NULL,
    payment_pidx    VARCHAR(100)  DEFAULT NULL,
    payment_txn_id  VARCHAR(100)  DEFAULT NULL,
    created_at      TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP     DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- ── 7. Order Items ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS order_items (
    id            INT AUTO_INCREMENT PRIMARY KEY,
    order_id      INT           NOT NULL,
    menu_item_id  INT           NOT NULL,
    quantity      INT           NOT NULL DEFAULT 1,
    unit_price    DECIMAL(10,2) NOT NULL,
    customization TEXT
);

-- ── 8. Coupons ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS coupons (
    id                INT AUTO_INCREMENT PRIMARY KEY,
    restaurant_id     INT           NOT NULL,
    code              VARCHAR(50)   NOT NULL,
    discount_type     ENUM('percent','fixed') NOT NULL DEFAULT 'percent',
    discount_value    DECIMAL(10,2) NOT NULL,
    min_order_amount  DECIMAL(10,2) DEFAULT 0.00,
    max_uses          INT           DEFAULT NULL,
    uses_count        INT           DEFAULT 0,
    expires_at        DATE          DEFAULT NULL,
    is_active         TINYINT(1)    DEFAULT 1,
    created_at        TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY unique_code (restaurant_id, code)
);


-- ============================================================
--  Sample data — delete this section if you don't need it.
-- ============================================================

-- Default superadmin account  (password: super123)
-- Change the password hash after first login!
INSERT IGNORE INTO restaurants (id, name, plan, status) VALUES (1, 'Sandip''s Cafe', 'pro', 'active');

INSERT IGNORE INTO users (restaurant_id, name, email, password, role)
VALUES (1, 'Super Admin', 'super@admin.com',
        '$2a$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', -- password: password
        'superadmin');

-- Default admin account for restaurant 1  (password: admin123)
INSERT IGNORE INTO users (restaurant_id, name, email, password, role)
VALUES (1, 'Admin', 'admin@canteen.com',
        '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lh8y', -- password: admin123
        'admin');

-- Starter categories
INSERT IGNORE INTO categories (restaurant_id, name, display_order) VALUES
(1, 'Main Course', 1),
(1, 'Snacks',      2),
(1, 'Drinks',      3);

-- A few sample tables
INSERT IGNORE INTO `tables` (restaurant_id, table_number) VALUES
(1, 'Table 1'),
(1, 'Table 2'),
(1, 'Table 3');
