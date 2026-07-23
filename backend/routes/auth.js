const express = require('express');
const router = express.Router();
const db = require('../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

router.post('/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const [rows] = await db.query('SELECT * FROM users WHERE email = ?', [email]);
        if (rows.length === 0) return res.status(401).json({ error: 'Invalid email or password' });
        const user = rows[0];
        const match = await bcrypt.compare(password, user.password_hash);
        if (!match) return res.status(401).json({ error: 'Invalid email or password' });
        const token = jwt.sign(
            { id: user.id, role: user.role, restaurant_id: user.restaurant_id },
            process.env.JWT_SECRET,
            { expiresIn: '8h' }
        );
        res.json({ token, role: user.role, name: user.name, restaurant_id: user.restaurant_id });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Login failed. Please try again.' });
    }
});

// Only works when no admin exists yet for this restaurant (safe for first-time setup)
router.post('/setup', async (req, res) => {
    const { restaurant_id, name, email, password, role } = req.body;
    if (!restaurant_id || !name || !email || !password)
        return res.status(400).json({ error: 'All fields are required' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return res.status(400).json({ error: 'Invalid email address' });
    try {
        const [existing] = await db.query('SELECT id FROM users WHERE restaurant_id = ?', [restaurant_id]);
        if (existing.length > 0)
            return res.status(403).json({ error: 'Admin already exists for this restaurant. Use login instead.' });
        const hash = await bcrypt.hash(password, 10);
        const safeRole = ['admin', 'kitchen'].includes(role) ? role : 'admin';
        const [result] = await db.query(
            'INSERT INTO users (restaurant_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
            [restaurant_id, name, email, hash, safeRole]
        );
        res.json({ message: 'User created!', id: result.insertId });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Setup failed. Please try again.' });
    }
});

module.exports = router;
