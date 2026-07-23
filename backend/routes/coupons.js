const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { verifyToken, ownedBy } = require('../middleware/auth');

// Public — validate a coupon before placing order
router.post('/apply', async (req, res) => {
    const { code, restaurant_id, order_total } = req.body;
    if (!code || !restaurant_id) return res.status(400).json({ error: 'Code and restaurant_id required' });

    try {
        const [[coupon]] = await db.query(
            `SELECT * FROM coupons
             WHERE UPPER(code) = UPPER(?) AND restaurant_id = ? AND is_active = 1
             AND (expires_at IS NULL OR expires_at >= CURDATE())
             AND (max_uses IS NULL OR uses_count < max_uses)`,
            [code, restaurant_id]
        );
        if (!coupon) return res.status(400).json({ error: 'Invalid or expired coupon code' });
        if (parseFloat(order_total) < parseFloat(coupon.min_order_amount))
            return res.status(400).json({ error: `Minimum order amount is Rs.${coupon.min_order_amount}` });

        let discount = coupon.discount_type === 'percent'
            ? Math.round(parseFloat(order_total) * parseFloat(coupon.discount_value) / 100)
            : parseFloat(coupon.discount_value);

        discount = Math.min(discount, parseFloat(order_total));
        res.json({ valid: true, discount_type: coupon.discount_type, discount_value: coupon.discount_value, discount_amount: discount, coupon_id: coupon.id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Admin — list coupons
router.get('/:restaurantId', verifyToken, async (req, res) => {
    if (!ownedBy(req, req.params.restaurantId)) return res.status(403).json({ error: 'Forbidden' });
    try {
        const [rows] = await db.query(
            'SELECT * FROM coupons WHERE restaurant_id = ? ORDER BY created_at DESC',
            [req.params.restaurantId]
        );
        res.json(rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch coupons' });
    }
});

// Admin — create coupon
router.post('/', verifyToken, async (req, res) => {
    const { restaurant_id, code, discount_type, discount_value, min_order_amount, max_uses, expires_at } = req.body;
    if (!restaurant_id || !code || !discount_value)
        return res.status(400).json({ error: 'restaurant_id, code, and discount_value are required' });
    if (!ownedBy(req, restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
    try {
        const [result] = await db.query(
            `INSERT INTO coupons (restaurant_id, code, discount_type, discount_value, min_order_amount, max_uses, expires_at)
             VALUES (?, UPPER(?), ?, ?, ?, ?, ?)`,
            [restaurant_id, code, discount_type || 'percent', discount_value,
             min_order_amount || 0, max_uses || null, expires_at || null]
        );
        res.json({ message: 'Coupon created!', id: result.insertId });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') return res.status(400).json({ error: 'Coupon code already exists' });
        res.status(500).json({ error: err.message });
    }
});

// Admin — toggle active/inactive
router.put('/:id/toggle', verifyToken, async (req, res) => {
    try {
        const [[coupon]] = await db.query('SELECT restaurant_id FROM coupons WHERE id = ?', [req.params.id]);
        if (!coupon) return res.status(404).json({ error: 'Coupon not found' });
        if (!ownedBy(req, coupon.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('UPDATE coupons SET is_active = NOT is_active WHERE id = ?', [req.params.id]);
        res.json({ message: 'Toggled!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to toggle coupon' });
    }
});

// Admin — delete coupon
router.delete('/:id', verifyToken, async (req, res) => {
    try {
        const [[coupon]] = await db.query('SELECT restaurant_id FROM coupons WHERE id = ?', [req.params.id]);
        if (!coupon) return res.status(404).json({ error: 'Coupon not found' });
        if (!ownedBy(req, coupon.restaurant_id)) return res.status(403).json({ error: 'Forbidden' });
        await db.query('DELETE FROM coupons WHERE id = ?', [req.params.id]);
        res.json({ message: 'Deleted!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete coupon' });
    }
});

module.exports = router;
