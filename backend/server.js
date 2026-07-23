const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const app = express();
const server = http.createServer(app);

// CORS_ORIGIN: explicit comma-separated allowlist (optional).
// APP_URL is only used for payment callback URLs, not for CORS access control.
// When CORS_ORIGIN is unset, all origins are allowed (correct for self-hosted LAN deployments
// where the phone's origin is the server's LAN IP, which differs from localhost).
const allowedOrigins = (process.env.CORS_ORIGIN || '')
    .split(',').map(s => s.trim()).filter(Boolean);

const corsOptions = {
    origin: (origin, cb) => {
        if (!origin || allowedOrigins.length === 0 || allowedOrigins.some(o => origin.startsWith(o))) {
            cb(null, true);
        } else {
            cb(new Error('CORS: origin not allowed'));
        }
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE']
};

const io = new Server(server, {
    cors: { origin: allowedOrigins.length ? allowedOrigins : '*', methods: ['GET', 'POST'] }
});

// Make io accessible in routes
app.set('io', io);

// Middleware
app.use(cors(corsOptions));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '../frontend')));
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// Routes
app.use('/api/menu', require('./routes/menu'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/register', require('./routes/register'));
app.use('/api/superadmin', require('./routes/superadmin'));
app.use('/api/qr', require('./routes/qr'));
app.use('/api/coupons', require('./routes/coupons'));
app.use('/api/payments', require('./routes/payments'));

// Serve HTML pages
app.get('/', (req, res) => res.sendFile(path.join(__dirname, '../frontend', 'index.html')));
app.get('/order', (req, res) => res.sendFile(path.join(__dirname, '../frontend', 'order.html')));
app.get('/kitchen', (req, res) => res.sendFile(path.join(__dirname, '../frontend', 'kitchen.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, '../frontend', 'admin.html')));
app.get('/superadmin', (req, res) => res.sendFile(path.join(__dirname, '../frontend', 'superadmin.html')));
app.get('/register', (req, res) => res.sendFile(path.join(__dirname, '../frontend', 'register.html')));
app.get('/order-tracking', (req, res) => res.sendFile(path.join(__dirname, '../frontend', 'order-tracking.html')));

// WebSocket connection with restaurant/order rooms
io.on('connection', (socket) => {
    socket.on('join_restaurant', (restaurantId) => {
        socket.join('restaurant_' + restaurantId);
    });
    socket.on('join_order', (orderId) => {
        socket.join('order_' + orderId);
    });
    socket.on('disconnect', () => {});
});

// Global error handler — keeps unhandled route errors from crashing the process
app.use((err, req, res, next) => {
    console.error(err);
    res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

// Start server
const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`Admin panel:   http://localhost:${PORT}/admin`);
    console.log(`Kitchen:       http://localhost:${PORT}/kitchen`);
    console.log(`Customer menu: http://localhost:${PORT}/order?table=1&restaurant=1`);
});