const express = require('express');
const router = express.Router();
const db = require('../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { verifySuperAdmin } = require('../middleware/auth');

const VALID_STATUSES = ['pending', 'active', 'suspended'];
const VALID_PLANS = ['starter', 'growth', 'pro'];

router.post('/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const [rows] = await db.query('SELECT * FROM super_admins WHERE email = ?', [email]);
        if (rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });
        const admin = rows[0];
        const match = await bcrypt.compare(password, admin.password_hash);
        if (!match) return res.status(401).json({ error: 'Invalid credentials' });
        const token = jwt.sign(
            { id: admin.id, role: 'superadmin' },
            process.env.JWT_SECRET,
            { expiresIn: '12h' }
        );
        res.json({ token, name: admin.name });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Login failed. Please try again.' });
    }
});

router.get('/restaurants', verifySuperAdmin, async (req, res) => {
    try {
        const [results] = await db.query(`
            SELECT r.*,
                (SELECT COUNT(*) FROM orders o WHERE o.restaurant_id = r.id) AS total_orders,
                (SELECT COALESCE(SUM(o.total_amount), 0) FROM orders o WHERE o.restaurant_id = r.id) AS total_revenue
            FROM restaurants r
            ORDER BY r.created_at DESC
        `);
        res.json(results);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.get('/restaurants/:id', verifySuperAdmin, async (req, res) => {
    try {
        const [[restaurant]] = await db.query('SELECT * FROM restaurants WHERE id = ?', [req.params.id]);
        if (!restaurant) return res.status(404).json({ error: 'Not found' });
        res.json(restaurant);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.put('/restaurants/:id/approve', verifySuperAdmin, async (req, res) => {
    const { plan, days } = req.body;
    if (plan && !VALID_PLANS.includes(plan))
        return res.status(400).json({ error: 'Invalid plan' });
    const expires = new Date();
    expires.setDate(expires.getDate() + (parseInt(days) || 30));
    const expiresStr = expires.toISOString().split('T')[0];
    try {
        await db.query(
            'UPDATE restaurants SET status = "active", plan = ?, plan_expires_at = ? WHERE id = ?',
            [plan || 'starter', expiresStr, req.params.id]
        );
        res.json({ message: 'Restaurant approved and activated!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.put('/restaurants/:id/reject', verifySuperAdmin, async (req, res) => {
    const reason = req.body.reason || 'Rejected by admin';
    try {
        await db.query(
            'UPDATE restaurants SET status = "suspended", notes = ? WHERE id = ?',
            [reason, req.params.id]
        );
        res.json({ message: 'Restaurant rejected.' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.put('/restaurants/:id/status', verifySuperAdmin, async (req, res) => {
    const { status } = req.body;
    if (!VALID_STATUSES.includes(status))
        return res.status(400).json({ error: `Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}` });
    try {
        await db.query('UPDATE restaurants SET status = ? WHERE id = ?', [status, req.params.id]);
        res.json({ message: 'Status updated!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.put('/restaurants/:id/plan', verifySuperAdmin, async (req, res) => {
    const { plan, days } = req.body;
    if (!VALID_PLANS.includes(plan))
        return res.status(400).json({ error: `Invalid plan. Must be one of: ${VALID_PLANS.join(', ')}` });
    const expires = new Date();
    expires.setDate(expires.getDate() + (parseInt(days) || 30));
    const expiresStr = expires.toISOString().split('T')[0];
    try {
        await db.query(
            'UPDATE restaurants SET plan = ?, plan_expires_at = ? WHERE id = ?',
            [plan, expiresStr, req.params.id]
        );
        res.json({ message: 'Plan updated!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.get('/stats', verifySuperAdmin, async (req, res) => {
    try {
        const [[counts]] = await db.query(`
            SELECT
                COUNT(*) AS total_restaurants,
                SUM(status = 'pending') AS pending,
                SUM(status = 'active') AS active,
                SUM(status = 'suspended') AS suspended
            FROM restaurants
        `);
        const [[orders]] = await db.query(`
            SELECT COUNT(*) AS total_orders, COALESCE(SUM(total_amount), 0) AS total_revenue
            FROM orders
        `);
        res.json({ ...counts, ...orders });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.post('/messages', verifySuperAdmin, async (req, res) => {
    const { restaurant_id, subject, message } = req.body;
    try {
        const [result] = await db.query(
            'INSERT INTO messages (restaurant_id, subject, message, from_super_admin) VALUES (?, ?, ?, 1)',
            [restaurant_id, subject, message]
        );
        res.json({ message: 'Message sent!', id: result.insertId });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.get('/messages/:restaurantId', verifySuperAdmin, async (req, res) => {
    try {
        const [results] = await db.query(
            'SELECT * FROM messages WHERE restaurant_id = ? ORDER BY created_at DESC',
            [req.params.restaurantId]
        );
        res.json(results);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.get('/orders', verifySuperAdmin, async (req, res) => {
    try {
        const [results] = await db.query(`
            SELECT o.*, r.name AS restaurant_name, t.table_number
            FROM orders o
            JOIN restaurants r ON r.id = o.restaurant_id
            JOIN \`tables\` t ON t.id = o.table_id
            ORDER BY o.created_at DESC
            LIMIT 100
        `);
        res.json(results);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;


