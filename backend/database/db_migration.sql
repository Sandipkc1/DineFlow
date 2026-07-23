-- Run these statements in MySQL Workbench to add new columns to an existing database.
-- If you get "Duplicate column name" errors, those columns already exist — ignore them.

-- Stock management columns
ALTER TABLE menu_items ADD COLUMN stock_quantity INT DEFAULT NULL COMMENT 'NULL = unlimited';
ALTER TABLE menu_items ADD COLUMN stock_status ENUM('in_stock','low_stock','out_of_stock') DEFAULT 'in_stock';
ALTER TABLE menu_items ADD COLUMN modifiers JSON DEFAULT NULL;

-- Order columns for coupons, payments, email
ALTER TABLE orders ADD COLUMN coupon_code VARCHAR(50) DEFAULT NULL;
ALTER TABLE orders ADD COLUMN discount_amount DECIMAL(10,2) DEFAULT 0.00;
ALTER TABLE orders ADD COLUMN customer_email VARCHAR(255) DEFAULT NULL;
ALTER TABLE orders ADD COLUMN payment_status VARCHAR(20) DEFAULT 'pending';

-- Khalti payment tracking columns
ALTER TABLE orders ADD COLUMN payment_pidx VARCHAR(100) DEFAULT NULL;
ALTER TABLE orders ADD COLUMN payment_txn_id VARCHAR(100) DEFAULT NULL;

-- Coupons table
CREATE TABLE IF NOT EXISTS coupons (
    id INT AUTO_INCREMENT PRIMARY KEY,
    restaurant_id INT NOT NULL,
    code VARCHAR(50) NOT NULL,
    discount_type ENUM('percent','fixed') NOT NULL DEFAULT 'percent',
    discount_value DECIMAL(10,2) NOT NULL,
    min_order_amount DECIMAL(10,2) DEFAULT 0.00,
    max_uses INT DEFAULT NULL,
    uses_count INT DEFAULT 0,
    expires_at DATE DEFAULT NULL,
    is_active TINYINT(1) DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY unique_code (restaurant_id, code)
);
