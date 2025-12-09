// server.js - Express Backend for Catholic Spiritual Resources
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs'); // Changed from 'bcrypt'
const jwt = require('jsonwebtoken');
const cors = require('cors');
const axios = require('axios');
const NodeCache = require('node-cache');
require('dotenv').config();

const app = express();
const cache = new NodeCache({ stdTTL: 3600 }); // 1 hour cache

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// MongoDB Connection
const mongoOptions = {
  tls: true,
  tlsAllowInvalidCertificates: true,
  serverSelectionTimeoutMS: 10000,
  socketTimeoutMS: 45000,
};

mongoose.connect(process.env.MONGODB_URI, mongoOptions)
  .then(() => {
    console.log('✅ MongoDB Connected Successfully');
    console.log('📊 Database:', mongoose.connection.name);
  })
  .catch(err => {
    console.error('❌ MongoDB Connection Error:', err.message);
    console.error('💡 Tip: Check your MongoDB Atlas settings');
  });

// User Schema
const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
  lastLogin: Date,
  preferences: {
    favoriteVerses: [String],
    favoritePrayers: [String],
    favoriteSaints: [String]
  }
});

// Prayer Journal Schema
const journalSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  content: { type: String, required: true },
  date: { type: Date, default: Date.now },
  category: { type: String, enum: ['prayer', 'reflection', 'gratitude', 'petition'], default: 'reflection' },
  tags: [String],
  isPrivate: { type: Boolean, default: true }
});

// Prayer Schema
const prayerSchema = new mongoose.Schema({
  name: { type: String, required: true },
  text: { type: String, required: true },
  category: { type: String, enum: ['traditional', 'liturgical', 'devotional', 'novena'], default: 'traditional' },
  language: { type: String, default: 'en' },
  popularity: { type: Number, default: 0 }
});

// Saint Schema
const saintSchema = new mongoose.Schema({
  name: { type: String, required: true },
  feastDay: String,
  patronOf: [String],
  biography: String,
  quotes: [String],
  imageUrl: String,
  popularity: { type: Number, default: 0 }
});

const User = mongoose.model('User', userSchema);
const Journal = mongoose.model('Journal', journalSchema);
const Prayer = mongoose.model('Prayer', prayerSchema);
const Saint = mongoose.model('Saint', saintSchema);

// Authentication Middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ error: 'Access token required' });

  jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key', (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid token' });
    req.user = user;
    next();
  });
};

// ============ AUTH ROUTES ============

// Register
app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password } = req.body;

    // Validation
    if (!username || !email || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }

    // Check if user exists
    const existingUser = await User.findOne({ $or: [{ email }, { username }] });
    if (existingUser) {
      return res.status(400).json({ error: 'User already exists' });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Create user
    const user = new User({
      username,
      email,
      password: hashedPassword
    });

    await user.save();

    // Generate token
    const token = jwt.sign(
      { id: user._id, username: user.username },
      process.env.JWT_SECRET || 'your-secret-key',
      { expiresIn: '7d' }
    );

    res.status(201).json({
      message: 'User created successfully',
      token,
      user: { id: user._id, username: user.username, email: user.email }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    // Find user
    const user = await User.findOne({ username });
    if (!user) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    // Check password
    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }

    // Update last login
    user.lastLogin = new Date();
    await user.save();

    // Generate token
    const token = jwt.sign(
      { id: user._id, username: user.username },
      process.env.JWT_SECRET || 'your-secret-key',
      { expiresIn: '7d' }
    );

    res.json({
      token,
      user: { id: user._id, username: user.username, email: user.email }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ BIBLE API ROUTES ============

// Get Daily Verse from ESV API
app.get('/api/bible/daily-verse', async (req, res) => {
  try {
    // Check cache
    const cached = cache.get('daily-verse');
    if (cached) {
      return res.json(cached);
    }

    const response = await axios.get('https://api.esv.org/v3/passage/text/', {
      params: {
        q: 'John 3:16', // You can implement daily verse rotation
        'include-headings': false,
        'include-footnotes': false,
        'include-short-copyright': false
      },
      headers: {
        'Authorization': `Token ${process.env.ESV_API_KEY}`
      }
    });

    const verseData = {
      text: response.data.passages[0],
      reference: response.data.canonical
    };

    cache.set('daily-verse', verseData);
    res.json(verseData);
  } catch (error) {
    // Fallback to local verses if API fails
    const fallbackVerses = [
      { text: "For God so loved the world...", reference: "John 3:16" }
    ];
    res.json(fallbackVerses[0]);
  }
});

// Search Bible Verses
app.get('/api/bible/search', async (req, res) => {
  try {
    const { query } = req.query;
    
    const response = await axios.get('https://api.esv.org/v3/passage/search/', {
      params: {
        q: query,
        'page-size': 10
      },
      headers: {
        'Authorization': `Token ${process.env.ESV_API_KEY}`
      }
    });

    res.json(response.data);
  } catch (error) {
    res.status(500).json({ error: 'Failed to search verses' });
  }
});

// ============ LITURGICAL CALENDAR API ============

app.get('/api/calendar/today', async (req, res) => {
  try {
    const cached = cache.get('liturgical-today');
    if (cached) {
      return res.json(cached);
    }

    const today = new Date().toISOString().split('T')[0];
    const response = await axios.get(`http://calapi.inadiutorium.cz/api/v0/en/calendars/default/${today}`);
    
    cache.set('liturgical-today', response.data, 86400); // 24 hour cache
    res.json(response.data);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch liturgical calendar' });
  }
});

// ============ PRAYER ROUTES ============

// Get all prayers
app.get('/api/prayers', async (req, res) => {
  try {
    const { category, search } = req.query;
    let query = {};

    if (category) query.category = category;
    if (search) {
      query.$or = [
        { name: new RegExp(search, 'i') },
        { text: new RegExp(search, 'i') }
      ];
    }

    const prayers = await Prayer.find(query).sort({ popularity: -1 });
    res.json(prayers);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get single prayer
app.get('/api/prayers/:id', async (req, res) => {
  try {
    const prayer = await Prayer.findById(req.params.id);
    if (!prayer) return res.status(404).json({ error: 'Prayer not found' });
    
    prayer.popularity += 1;
    await prayer.save();
    
    res.json(prayer);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ SAINT ROUTES ============

// Get all saints
app.get('/api/saints', async (req, res) => {
  try {
    const { search } = req.query;
    let query = {};

    if (search) {
      query.$or = [
        { name: new RegExp(search, 'i') },
        { patronOf: new RegExp(search, 'i') }
      ];
    }

    const saints = await Saint.find(query).sort({ popularity: -1 });
    res.json(saints);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get saint of the day
app.get('/api/saints/daily', async (req, res) => {
  try {
    const today = new Date();
    const month = today.getMonth() + 1;
    const day = today.getDate();
    const feastDay = `${month}/${day}`;

    const saint = await Saint.findOne({ feastDay: new RegExp(feastDay) });
    
    if (saint) {
      res.json(saint);
    } else {
      // Random saint if no feast day match
      const count = await Saint.countDocuments();
      const random = Math.floor(Math.random() * count);
      const randomSaint = await Saint.findOne().skip(random);
      res.json(randomSaint);
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ JOURNAL ROUTES (Protected) ============

// Create journal entry
app.post('/api/journal', authenticateToken, async (req, res) => {
  try {
    const { title, content, category, tags } = req.body;

    const entry = new Journal({
      userId: req.user.id,
      title,
      content,
      category,
      tags
    });

    await entry.save();
    res.status(201).json(entry);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get user's journal entries
app.get('/api/journal', authenticateToken, async (req, res) => {
  try {
    const { category, search, startDate, endDate } = req.query;
    let query = { userId: req.user.id };

    if (category) query.category = category;
    if (search) {
      query.$or = [
        { title: new RegExp(search, 'i') },
        { content: new RegExp(search, 'i') }
      ];
    }
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate);
      if (endDate) query.date.$lte = new Date(endDate);
    }

    const entries = await Journal.find(query).sort({ date: -1 });
    res.json(entries);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update journal entry
app.put('/api/journal/:id', authenticateToken, async (req, res) => {
  try {
    const entry = await Journal.findOne({ _id: req.params.id, userId: req.user.id });
    if (!entry) return res.status(404).json({ error: 'Entry not found' });

    Object.assign(entry, req.body);
    await entry.save();
    res.json(entry);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete journal entry
app.delete('/api/journal/:id', authenticateToken, async (req, res) => {
  try {
    const entry = await Journal.findOneAndDelete({ _id: req.params.id, userId: req.user.id });
    if (!entry) return res.status(404).json({ error: 'Entry not found' });
    res.json({ message: 'Entry deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ USER PREFERENCES ROUTES ============

app.get('/api/user/preferences', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('preferences');
    res.json(user.preferences);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.put('/api/user/preferences', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    user.preferences = { ...user.preferences, ...req.body };
    await user.save();
    res.json(user.preferences);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============ SEED DATABASE ============

app.post('/api/seed', async (req, res) => {
  try {
    // Seed prayers
    const prayers = [
      { name: "Our Father", text: "Our Father, who art in heaven...", category: "traditional" },
      { name: "Hail Mary", text: "Hail Mary, full of grace...", category: "traditional" },
      { name: "Glory Be", text: "Glory be to the Father...", category: "traditional" }
    ];
    await Prayer.insertMany(prayers);

    // Seed saints
    const saints = [
      { 
        name: "Saint Francis of Assisi", 
        feastDay: "October 4", 
        patronOf: ["animals", "ecology", "merchants"],
        biography: "Founded the Franciscan order..."
      },
      {
        name: "Saint Teresa of Calcutta",
        feastDay: "September 5",
        patronOf: ["poor", "sick", "missionaries"],
        biography: "Dedicated her life to serving the poorest..."
      }
    ];
    await Saint.insertMany(saints);

    res.json({ message: 'Database seeded successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});