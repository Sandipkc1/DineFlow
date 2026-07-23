const express = require('express');
const router = express.Router();
const db = require('../config/db');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = path.join(__dirname, '../../uploads');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + '-' + Math.round(Math.random() * 1e9) + path.extname(file.originalname));
    }
});
const upload = multer({
    storage,
    limits: { fileSize: 2 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
        allowed.includes(file.mimetype) ? cb(null, true) : cb(new Error('Only image files are allowed!'));
    }
});

router.post('/', upload.single('logo'), async (req, res) => {
    const { business_name, owner_name, phone, email, password, address, num_tables, plan } = req.body;

    if (!business_name || !owner_name || !phone || !email || !password)
        return res.status(400).json({ error: 'Please fill in all required fields!' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return res.status(400).json({ error: 'Invalid email address' });
    if (password.length < 6)
        return res.status(400).json({ error: 'Password must be at least 6 characters!' });

    const conn = await db.getConnection();
    try {
        const [existing] = await conn.query('SELECT id FROM restaurants WHERE owner_email = ?', [email]);
        if (existing.length > 0)
            return res.status(400).json({ error: 'This email is already registered! Please login.' });

        await conn.beginTransaction();

        const hashedPassword = await bcrypt.hash(password, 10);
        const logoPath = req.file ? '/uploads/' + req.file.filename : null;

        const [restaurantResult] = await conn.query(
            'INSERT INTO restaurants (name, address, owner_name, owner_email, owner_phone, status, plan, logo_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [business_name, address || '', owner_name, email, phone, 'pending', plan || 'starter', logoPath]
        );
        const restaurantId = restaurantResult.insertId;

        const numTables = Math.max(1, Math.min(parseInt(num_tables) || 5, 100));
        const tableValues = Array.from({ length: numTables }, (_, i) => [restaurantId, 'Table ' + (i + 1)]);
        await conn.query('INSERT INTO `tables` (restaurant_id, table_number) VALUES ?', [tableValues]);

        await conn.query(
            'INSERT INTO users (restaurant_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
            [restaurantId, owner_name, email, hashedPassword, 'admin']
        );

        await conn.query(
            `INSERT INTO categories (restaurant_id, name, display_order) VALUES
             (?, 'Main Course', 1), (?, 'Snacks', 2), (?, 'Drinks', 3), (?, 'Desserts', 4)`,
            [restaurantId, restaurantId, restaurantId, restaurantId]
        );

        await conn.commit();
        res.json({
            success: true,
            message: 'Registration successful! Your account is under review. We will activate it within 24 hours.',
            restaurant_id: restaurantId
        });
    } catch (err) {
        await conn.rollback();
        console.error(err);
        res.status(500).json({ error: 'Registration failed. Please try again.' });
    } finally {
        conn.release();
    }
});

module.exports = router;
