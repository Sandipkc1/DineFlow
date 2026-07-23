const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { verifyToken, ownedBy } = require('../middleware/auth');

// ── Public ────────────────────────────────────────────────────────────────────

// Escape a value for safe inclusion in a CSV cell
function csvCell(val) {
    if (val === null || val === undefined) return '""';
    const s = String(val).replace(/"/g, '""');
    return `"${s}"`;
}

router.post('/', async (req, res) => {
    const { restaurant_id, table_id, items, payment_method, notes, coupon_code, discount_amount } = req.body;
    if (!restaurant_id || !table_id)
        return res.status(400).json({ error: 'restaurant_id and table_id are required' });
    if (!Array.isArray(items) || items.length === 0)
        return res.status(400).json({ error: 'No items in order' });
    if (items.length > 50)
        return res.status(400).json({ error: 'Too many items in a single order' });
    for (const item of items) {
        const qty = parseInt(item.quantity);
        if (!item.menu_item_id || isNaN(qty) || qty < 1 || qty > 99)
            return res.status(400).json({ error: 'Invalid item or quantity' });
        item.quantity = qty;
    }

    try {
        const itemIds = items.map(i => i.menu_item_id);
        const [menuItems] = await db.query(
            'SELECT id, price, name FROM menu_items WHERE id IN (?) AND restaurant_id = ? AND is_available = 1',
            [itemIds, restaurant_id]
        );
        if (menuItems.length !== itemIds.length)
            return res.status(400).json({ error: 'One or more items are invalid or unavailable' });

        const priceMap = {};
        menuItems.forEach(m => { priceMap[m.id] = m.price; });
        let subtotal = 0;
        items.forEach(i => { subtotal += priceMap[i.menu_item_id] * i.quantity; });

        // Validate and apply coupon server-side
        let validatedDiscount = 0;
        let appliedCoupon = null;
        if (coupon_code) {
            const [[coupon]] = await db.query(
                `SELECT * FROM coupons WHERE UPPER(code) = UPPER(?) AND restaurant_id = ? AND is_active = 1
                 AND (expires_at IS NULL OR expires_at >= CURDATE())
                 AND (max_uses IS NULL OR uses_count < max_uses)`,
                [coupon_code, restaurant_id]
            );
            if (coupon && subtotal >= parseFloat(coupon.min_order_amount)) {
                validatedDiscount = coupon.discount_type === 'percent'
                    ? Math.round(subtotal * parseFloat(coupon.discount_value) / 100)
                    : Math.min(parseFloat(coupon.discount_value), subtotal);
                appliedCoupon = coupon;
            }
        }
        const total = Math.max(0, subtotal - validatedDiscount);

        const [result] = await db.query(
            `INSERT INTO orders (restaurant_id, table_id, payment_method, total_amount, notes, coupon_code, discount_amount)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [restaurant_id, table_id, payment_method || 'cod', total, notes || '',
             appliedCoupon ? appliedCoupon.code : null, validatedDiscount]
        );
        const orderId = result.insertId;

        const orderItems = items.map(i => [orderId, i.menu_item_id, i.quantity, priceMap[i.menu_item_id], i.customization || '']);
        await db.query('INSERT INTO order_items (order_id, menu_item_id, quantity, unit_price, customization) VALUES ?', [orderItems]);

        // Decrement stock where tracked
        for (const i of items) {
            await db.query(
                `UPDATE menu_items SET stock_quantity = GREATEST(0, stock_quantity - ?)
                 WHERE id = ? AND stock_quantity IS NOT NULL`,
                [i.quantity, i.menu_item_id]
            );
            // Auto mark out_of_stock when hits 0
            await db.query(
                `UPDATE menu_items SET stock_status = 'out_of_stock', is_available = 0
                 WHERE id = ? AND stock_quantity IS NOT NULL AND stock_quantity = 0`,
                [i.menu_item_id]
            );
            await db.query(
                `UPDATE menu_items SET stock_status = 'low_stock'
                 WHERE id = ? AND stock_quantity IS NOT NULL AND stock_quantity > 0 AND stock_quantity <= 5`,
                [i.menu_item_id]
            );
        }

        if (appliedCoupon)
            await db.query('UPDATE coupons SET uses_count = uses_count + 1 WHERE id = ?', [appliedCoupon.id]);

        const io = req.app.get('io');
        if (io) io.to('restaurant_' + restaurant_id).emit('new_order', { orderId, table_id, total, items });

        res.json({ message: 'Order placed!', orderId, total, discount_amount: validatedDiscount });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Specific routes BEFORE /:orderId wildcard ──────────────────────────────────

router.get('/kitchen/:restaurantId', verifyToken, async (req, res) => {
    if (!ownedBy(req, req.params.restaurantId)) return res.status(403).json({ error: 'Forbidden' });
    try {
        const [results] = await db.query(`
            SELECT o.id, o.status, o.total_amount, o.created_at, o.notes,
                   t.table_number, o.payment_method,
                   GROUP_CONCAT(CONCAT(oi.quantity, 'x ', m.name) SEPARATOR ', ') AS items_summary
            FROM orders o
            JOIN \`tables\` t ON t.id = o.table_id
            JOIN order_items oi ON oi.order_id = o.id
            JOIN menu_items m ON m.id = oi.menu_item_id
            WHERE o.restaurant_id = ? AND o.status NOT IN ('served', 'cancelled')
            GROUP BY o.id
            ORDER BY o.created_at ASC
        `, [req.params.restaurantId]);
        res.json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/all/:restaurantId', verifyToken, async (req, res) => {
    if (!ownedBy(req, req.params.restaurantId)) return res.status(403).json({ error: 'Forbidden' });
    try {
        const [results] = await db.query(`
            SELECT o.id, o.status, o.total_amount, o.created_at,
                   t.table_number, o.payment_method, o.payment_status,
                   o.coupon_code, o.discount_amount,
                   GROUP_CONCAT(CONCAT(oi.quantity, 'x ', m.name) SEPARATOR ', ') AS items_summary
            FROM orders o
            JOIN \`tables\` t ON t.id = o.table_id
            JOIN order_items oi ON oi.order_id = o.id
            JOIN menu_items m ON m.id = oi.menu_item_id
            WHERE o.restaurant_id = ?
            GROUP BY o.id
            ORDER BY o.created_at DESC
        `, [req.params.restaurantId]);
        res.json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/wait-time/:restaurantId', async (req, res) => {
    try {
        const [[{ count }]] = await db.query(
            "SELECT COUNT(*) AS count FROM orders WHERE restaurant_id = ? AND status IN ('pending','preparing')",
            [req.params.restaurantId]
        );
        // Approx 7 minutes per active order, minimum 5
        const minutes = Math.max(5, count * 7);
        res.json({ active_orders: count, estimated_minutes: minutes });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/table-history/:tableId', async (req, res) => {
    try {
        const [results] = await db.query(`
            SELECT o.id, o.status, o.total_amount, o.created_at, o.payment_method,
                   GROUP_CONCAT(CONCAT(oi.quantity, 'x ', m.name) SEPARATOR ', ') AS items_summary
            FROM orders o
            JOIN order_items oi ON oi.order_id = o.id
            JOIN menu_items m ON m.id = oi.menu_item_id
            WHERE o.table_id = ? AND DATE(o.created_at) = CURDATE()
            GROUP BY o.id
            ORDER BY o.created_at DESC
        `, [req.params.tableId]);
        res.json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CSV export
router.get('/export/:restaurantId', verifyToken, async (req, res) => {
    if (!ownedBy(req, req.params.restaurantId)) return res.status(403).json({ error: 'Forbidden' });
    try {
        const [rows] = await db.query(`
            SELECT o.id, t.table_number, o.status, o.payment_method,
                   o.total_amount, o.discount_amount, o.coupon_code,
                   GROUP_CONCAT(CONCAT(oi.quantity, 'x ', m.name) SEPARATOR ' | ') AS items,
                   o.created_at
            FROM orders o
            JOIN \`tables\` t ON t.id = o.table_id
            JOIN order_items oi ON oi.order_id = o.id
            JOIN menu_items m ON m.id = oi.menu_item_id
            WHERE o.restaurant_id = ?
            GROUP BY o.id
            ORDER BY o.created_at DESC
        `, [req.params.restaurantId]);

        const header = 'Order ID,Table,Status,Payment,Total (Rs.),Discount (Rs.),Coupon,Items,Date\n';
        const body = rows.map(r =>
            [r.id, csvCell(r.table_number), csvCell(r.status), csvCell(r.payment_method),
             r.total_amount, r.discount_amount || 0, csvCell(r.coupon_code),
             csvCell(r.items), csvCell(new Date(r.created_at).toLocaleString())].join(',')
        ).join('\n');

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="orders_${req.params.restaurantId}_${Date.now()}.csv"`);
        res.send(header + body);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/report/:restaurantId', verifyToken, async (req, res) => {
    if (!ownedBy(req, req.params.restaurantId)) return res.status(403).json({ error: 'Forbidden' });
    const rid = req.params.restaurantId;
    try {
        const [[today]] = await db.query(`SELECT COUNT(*) AS total_orders, COALESCE(SUM(total_amount),0) AS revenue FROM orders WHERE restaurant_id=? AND DATE(created_at)=CURDATE() AND status!='cancelled'`, [rid]);
        const [[weekly]] = await db.query(`SELECT COUNT(*) AS total_orders, COALESCE(SUM(total_amount),0) AS revenue FROM orders WHERE restaurant_id=? AND created_at>=DATE_SUB(NOW(),INTERVAL 7 DAY) AND status!='cancelled'`, [rid]);
        const [[monthly]] = await db.query(`SELECT COUNT(*) AS total_orders, COALESCE(SUM(total_amount),0) AS revenue FROM orders WHERE restaurant_id=? AND MONTH(created_at)=MONTH(NOW()) AND YEAR(created_at)=YEAR(NOW()) AND status!='cancelled'`, [rid]);
        const [daily_chart] = await db.query(`SELECT DATE(created_at) AS date, COALESCE(SUM(total_amount),0) AS revenue FROM orders WHERE restaurant_id=? AND created_at>=DATE_SUB(NOW(),INTERVAL 7 DAY) AND status!='cancelled' GROUP BY DATE(created_at) ORDER BY date ASC`, [rid]);
        const [monthly_chart] = await db.query(`SELECT DATE_FORMAT(created_at,'%Y-%m') AS month, COALESCE(SUM(total_amount),0) AS revenue FROM orders WHERE restaurant_id=? AND created_at>=DATE_SUB(NOW(),INTERVAL 6 MONTH) AND status!='cancelled' GROUP BY month ORDER BY month ASC`, [rid]);
        const [best_items] = await db.query(`SELECT m.name, SUM(oi.quantity) AS total_sold, SUM(oi.quantity*oi.unit_price) AS total_revenue FROM order_items oi JOIN menu_items m ON m.id=oi.menu_item_id JOIN orders o ON o.id=oi.order_id WHERE o.restaurant_id=? AND o.status!='cancelled' GROUP BY m.id,m.name ORDER BY total_sold DESC LIMIT 5`, [rid]);
        const [by_payment] = await db.query(`SELECT payment_method, COUNT(*) AS count, COALESCE(SUM(total_amount),0) AS revenue FROM orders WHERE restaurant_id=? AND status!='cancelled' GROUP BY payment_method`, [rid]);
        // Peak hours: orders by hour of day
        const [peak_hours] = await db.query(`SELECT HOUR(created_at) AS hour, COUNT(*) AS count FROM orders WHERE restaurant_id=? AND created_at>=DATE_SUB(NOW(),INTERVAL 30 DAY) AND status!='cancelled' GROUP BY HOUR(created_at) ORDER BY hour ASC`, [rid]);

        res.json({ today, weekly, monthly, daily_chart, monthly_chart, best_items, by_payment, peak_hours });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Receipt data for a single order (admin)
router.get('/:orderId/receipt', verifyToken, async (req, res) => {
    const orderId = parseInt(req.params.orderId);
    if (!orderId) return res.status(400).json({ error: 'Invalid order ID' });
    try {
        const [[order]] = await db.query(`
            SELECT o.*, t.table_number, r.name AS restaurant_name, r.address AS restaurant_address, r.logo_path
            FROM orders o
            JOIN \`tables\` t ON t.id = o.table_id
            JOIN restaurants r ON r.id = o.restaurant_id
            WHERE o.id = ?
        `, [orderId]);
        if (!order) return res.status(404).json({ error: 'Order not found' });
        if (!ownedBy(req, order.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });

        const [items] = await db.query(`
            SELECT oi.quantity, oi.unit_price, oi.customization, m.name
            FROM order_items oi
            JOIN menu_items m ON m.id = oi.menu_item_id
            WHERE oi.order_id = ?
            ORDER BY oi.id ASC
        `, [orderId]);

        res.json({ ...order, items });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch receipt data' });
    }
});

// Public — customer order tracking
router.get('/:orderId', async (req, res) => {
    try {
        const [results] = await db.query(`
            SELECT o.*, t.table_number, oi.quantity, oi.unit_price, oi.customization, m.name AS item_name
            FROM orders o
            JOIN \`tables\` t ON t.id = o.table_id
            JOIN order_items oi ON oi.order_id = o.id
            JOIN menu_items m ON m.id = oi.menu_item_id
            WHERE o.id = ?
        `, [req.params.orderId]);
        if (results.length === 0) return res.status(404).json({ error: 'Order not found' });

        const order = {
            id: results[0].id, table_number: results[0].table_number, status: results[0].status,
            total_amount: results[0].total_amount, payment_method: results[0].payment_method,
            payment_status: results[0].payment_status, notes: results[0].notes,
            coupon_code: results[0].coupon_code, discount_amount: results[0].discount_amount,
            created_at: results[0].created_at,
            items: results.map(r => ({ name: r.item_name, quantity: r.quantity, unit_price: r.unit_price, customization: r.customization }))
        };
        res.json(order);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.put('/:orderId/status', verifyToken, async (req, res) => {
    const { status } = req.body;
    const valid = ['pending', 'preparing', 'ready', 'served', 'cancelled'];
    if (!valid.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    try {
        const [[order]] = await db.query('SELECT restaurant_id FROM orders WHERE id = ?', [req.params.orderId]);
        if (!order) return res.status(404).json({ error: 'Order not found' });
        if (!ownedBy(req, order.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('UPDATE orders SET status = ? WHERE id = ?', [status, req.params.orderId]);
        const io = req.app.get('io');
        if (io) {
            io.to('restaurant_' + order.restaurant_id).emit('order_updated', { orderId: req.params.orderId, status });
            io.to('order_' + req.params.orderId).emit('order_updated', { orderId: req.params.orderId, status });
        }
        res.json({ message: `Order status updated to ${status}` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.put('/:orderId', verifyToken, async (req, res) => {
    const { status, payment_method, payment_status, notes } = req.body;
    const validStatus = ['pending', 'preparing', 'ready', 'served', 'cancelled'];
    const validPayMethod = ['cod', 'khalti', 'esewa', 'card'];
    const validPayStatus = ['pending', 'paid', 'failed', 'cancelled'];

    if (status && !validStatus.includes(status))
        return res.status(400).json({ error: 'Invalid status' });
    if (payment_method && !validPayMethod.includes(payment_method))
        return res.status(400).json({ error: 'Invalid payment_method' });
    if (payment_status && !validPayStatus.includes(payment_status))
        return res.status(400).json({ error: 'Invalid payment_status' });

    try {
        const [[order]] = await db.query('SELECT restaurant_id, status AS old_status FROM orders WHERE id = ?', [req.params.orderId]);
        if (!order) return res.status(404).json({ error: 'Order not found' });
        if (!ownedBy(req, order.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });

        const cols = [];
        const vals = [];
        if (status)         { cols.push('status = ?');         vals.push(status); }
        if (payment_method) { cols.push('payment_method = ?'); vals.push(payment_method); }
        if (payment_status) { cols.push('payment_status = ?'); vals.push(payment_status); }
        if (notes !== undefined) { cols.push('notes = ?');     vals.push(notes); }
        if (cols.length === 0) return res.status(400).json({ error: 'No fields to update' });

        vals.push(req.params.orderId);
        await db.query(`UPDATE orders SET ${cols.join(', ')} WHERE id = ?`, vals);

        if (status && status !== order.old_status) {
            const io = req.app.get('io');
            if (io) {
                io.to('restaurant_' + order.restaurant_id).emit('order_updated', { orderId: req.params.orderId, status });
                io.to('order_' + req.params.orderId).emit('order_updated', { orderId: req.params.orderId, status });
            }
        }
        res.json({ message: 'Order updated' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/:orderId', verifyToken, async (req, res) => {
    try {
        const [[order]] = await db.query('SELECT restaurant_id FROM orders WHERE id = ?', [req.params.orderId]);
        if (!order) return res.status(404).json({ error: 'Order not found' });
        if (!ownedBy(req, order.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('DELETE FROM order_items WHERE order_id = ?', [req.params.orderId]);
        await db.query('DELETE FROM orders WHERE id = ?', [req.params.orderId]);
        res.json({ message: 'Order deleted' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
