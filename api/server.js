// api/server.js - V2 FINAL LISTA PARA PRODUCCIÓN Y DESARROLLO
const express = require('express');
const cors = require('cors');
const path = require('path');
const SheetsDB = require('./sheets-db');

const app = express();

// ✅ CORS configurado para producción y desarrollo
const allowedOrigins = process.env.ALLOWED_ORIGINS 
  ? process.env.ALLOWED_ORIGINS.split(',')
  : ['http://localhost:3000', 'http://localhost:5500'];

app.use(cors({
  origin: process.env.NODE_ENV === 'production' 
    ? allowedOrigins 
    : '*',
  credentials: true
}));

app.use(express.json({ limit: '10mb' }));

// ✅ Configuración
const PUBLIC_DIR = path.join(process.cwd(), 'public');
const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '1SfoCefyVpqnjykWVLQGkfavWV45fQJ6StTNwGcKmw7g';
const db = new SheetsDB(SPREADSHEET_ID);

// ✅ Rate Limiting CONDICIONAL (solo en producción)
if (process.env.NODE_ENV === 'production') {
  const rateLimit = require('express-rate-limit');
  
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200, // Más permisivo: 200 req/15min
    message: { error: 'Too many requests, please try again later' },
    standardHeaders: true,
    legacyHeaders: false,
  });
  
  app.use('/api/', limiter);
  console.log('🛡️ Rate limiting enabled (200 req/15min)');
}

// 🌐 Servir archivos estáticos en desarrollo
if (process.env.NODE_ENV !== 'production') {
  app.use(express.static(PUBLIC_DIR));
  console.log(`📁 Static files: ${PUBLIC_DIR}`);
}

// ========== 🔧 MIDDLEWARES REUTILIZABLES ==========
const validateRequired = (fields) => (req, res, next) => {
  const missing = fields.filter(field => !req.body[field]);
  if (missing.length > 0) {
    return res.status(400).json({ 
      error: `Missing required fields: ${missing.join(', ')}` 
    });
  }
  next();
};

const validateId = (req, res, next) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) {
    return res.status(400).json({ error: 'Invalid ID format' });
  }
  req.params.id = id;
  next();
};

// ========== 🔧 DEBUG ENDPOINT ==========
app.get('/api/debug', async (req, res) => {
  try {
    const envCheck = {
      SERVICE_ACCOUNT_JSON: !!process.env.SERVICE_ACCOUNT_JSON,
      GOOGLE_CLIENT_EMAIL: !!process.env.GOOGLE_CLIENT_EMAIL,
      GOOGLE_PRIVATE_KEY: !!process.env.GOOGLE_PRIVATE_KEY,
      GOOGLE_PRIVATE_KEY_length: process.env.GOOGLE_PRIVATE_KEY?.length || 0,
      SPREADSHEET_ID: !!process.env.SPREADSHEET_ID,
      NODE_ENV: process.env.NODE_ENV || 'development',
      ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || 'not set'
    };

    const connectionTest = await db.testConnection();

    let sampleData = null;
    try {
      const artesanos = await db.getAll('artesanos');
      sampleData = {
        totalArtesanos: artesanos.length,
        primerArtesano: artesanos[0] || null,
        cacheStatus: connectionTest.cacheKeys
      };
    } catch (err) {
      sampleData = { error: err.message };
    }

    res.json({
      status: '✅ API funcionando',
      timestamp: new Date().toISOString(),
      environment: envCheck,
      googleSheetsConnection: connectionTest,
      dataTest: sampleData,
      notes: process.env.NODE_ENV === 'production'
        ? ['⚠️ Considera deshabilitar /api/debug en producción']
        : ['✅ Modo desarrollo activo']
    });
  } catch (error) {
    console.error('❌ /api/debug:', error);
    res.status(500).json({
      status: 'ERROR',
      error: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

// ========== 💚 HEALTH CHECK ==========
app.get('/api/health', async (req, res) => {
  try {
    const sheetsTest = await db.testConnection();
    
    res.json({
      status: sheetsTest.success ? 'OK' : 'ERROR',
      timestamp: new Date().toISOString(),
      environment: process.env.NODE_ENV || 'development',
      googleSheets: sheetsTest,
      uptime: Math.floor(process.uptime()),
      version: '2.0.0'
    });
  } catch (error) {
    res.status(503).json({
      status: 'ERROR',
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// ========== 📊 ARTESANOS ==========
app.get('/api/artesanos', async (req, res) => {
  try {
    const artesanos = await db.getAll('artesanos');
    res.json({ artesanos });
  } catch (error) {
    console.error('❌ /api/artesanos:', error.message);
    res.status(500).json({ error: 'Failed to fetch artesanos' });
  }
});

app.get('/api/artesanos/:id', validateId, async (req, res) => {
  try {
    const artesano = await db.getById(req.params.id, 'artesanos');
    
    if (!artesano) {
      return res.status(404).json({ error: 'Artesano not found' });
    }
    
    res.json(artesano);
  } catch (error) {
    console.error('❌ /api/artesanos/:id:', error.message);
    res.status(500).json({ error: 'Failed to fetch artesano' });
  }
});

// ========== 🎨 PRODUCTOS ==========
app.get('/api/productos', async (req, res) => {
  try {
    const productos = await db.getAll('productos');
    res.json({ productos });
  } catch (error) {
    console.error('❌ /api/productos:', error.message);
    res.status(500).json({ error: 'Failed to fetch productos' });
  }
});

app.get('/api/productos/:id', validateId, async (req, res) => {
  try {
    const producto = await db.getById(req.params.id, 'productos');
    
    if (!producto) {
      return res.status(404).json({ error: 'Producto not found' });
    }
    
    res.json(producto);
  } catch (error) {
    console.error('❌ /api/productos/:id:', error.message);
    res.status(500).json({ error: 'Failed to fetch producto' });
  }
});

app.get('/api/productos/categoria/:categoria', async (req, res) => {
  try {
    const categoria = req.params.categoria.toLowerCase();
    const productos = await db.getAll('productos');
    const filtered = productos.filter(p => 
      p.categoria?.toLowerCase() === categoria
    );
    
    res.json({ productos: filtered });
  } catch (error) {
    console.error('❌ /api/productos/categoria:', error.message);
    res.status(500).json({ error: 'Failed to fetch by category' });
  }
});

// ========== 🖼️ PRODUCTOS IMÁGENES ==========
app.get('/api/productos/:id/imagenes', validateId, async (req, res) => {
  try {
    const imagenes = await db.getByRelationId(req.params.id, 'idProducto', 'productos_imagenes');
    res.json({ imagenes });
  } catch (error) {
    console.error('❌ /api/productos/:id/imagenes:', error.message);
    res.status(500).json({ error: 'Failed to fetch product images' });
  }
});

app.get('/api/productos-imagenes', async (req, res) => {
  try {
    const imagenes = await db.getAll('productos_imagenes');
    res.json({ imagenes });
  } catch (error) {
    console.error('❌ /api/productos-imagenes:', error.message);
    res.status(500).json({ error: 'Failed to fetch images' });
  }
});

// ========== 🚀 PROYECTOS ==========
app.get('/api/proyectos', async (req, res) => {
  try {
    const proyectos = await db.getAll('proyectos');
    res.json({ proyectos });
  } catch (error) {
    console.error('❌ /api/proyectos:', error.message);
    res.status(500).json({ error: 'Failed to fetch proyectos' });
  }
});

app.get('/api/proyectos/:id', validateId, async (req, res) => {
  try {
    const proyecto = await db.getById(req.params.id, 'proyectos');
    
    if (!proyecto) {
      return res.status(404).json({ error: 'Proyecto not found' });
    }
    
    res.json(proyecto);
  } catch (error) {
    console.error('❌ /api/proyectos/:id:', error.message);
    res.status(500).json({ error: 'Failed to fetch proyecto' });
  }
});

// ========== 🖼️ PROYECTOS IMÁGENES ==========
app.get('/api/proyectos/:id/imagenes', validateId, async (req, res) => {
  try {
    const imagenes = await db.getByRelationId(req.params.id, 'idProyecto', 'proyectos_imagenes');
    res.json({ imagenes });
  } catch (error) {
    console.error('❌ /api/proyectos/:id/imagenes:', error.message);
    res.status(500).json({ error: 'Failed to fetch project images' });
  }
});

app.get('/api/proyectos-imagenes', async (req, res) => {
  try {
    const imagenes = await db.getAll('proyectos_imagenes');
    res.json({ imagenes });
  } catch (error) {
    console.error('❌ /api/proyectos-imagenes:', error.message);
    res.status(500).json({ error: 'Failed to fetch images' });
  }
});

// ========== 👥 VOLUNTARIOS ==========
app.get('/api/voluntarios', async (req, res) => {
  try {
    const voluntarios = await db.getAll('voluntarios');
    res.json({ voluntarios });
  } catch (error) {
    console.error('❌ /api/voluntarios:', error.message);
    res.status(500).json({ error: 'Failed to fetch voluntarios' });
  }
});

app.get('/api/voluntarios/:id', validateId, async (req, res) => {
  try {
    const voluntario = await db.getById(req.params.id, 'voluntarios');
    
    if (!voluntario) {
      return res.status(404).json({ error: 'Voluntario not found' });
    }
    
    res.json(voluntario);
  } catch (error) {
    console.error('❌ /api/voluntarios/:id:', error.message);
    res.status(500).json({ error: 'Failed to fetch voluntario' });
  }
});

// ========== 📝 ARTÍCULOS BLOG ==========
app.get('/api/articulosBlog', async (req, res) => {
  try {
    const articulos = await db.getAll('articulosBlog');
    res.json({ articulos });
  } catch (error) {
    console.error('❌ /api/articulosBlog:', error.message);
    res.status(500).json({ error: 'Failed to fetch articulos' });
  }
});

app.get('/api/articulosBlog/:id', validateId, async (req, res) => {
  try {
    const articulo = await db.getById(req.params.id, 'articulosBlog');
    
    if (!articulo) {
      return res.status(404).json({ error: 'Articulo not found' });
    }
    
    res.json(articulo);
  } catch (error) {
    console.error('❌ /api/articulosBlog/:id:', error.message);
    res.status(500).json({ error: 'Failed to fetch articulo' });
  }
});

// ========== 📧 CONSULTAS ==========
app.get('/api/consultas', async (req, res) => {
  try {
    const consultas = await db.getAll('consultas');
    res.json({ consultas });
  } catch (error) {
    console.error('❌ GET /api/consultas:', error.message);
    res.status(500).json({ error: 'Failed to fetch consultas' });
  }
});

app.post('/api/consultas', 
  validateRequired(['clienteNombre', 'clienteEmail', 'mensaje']),
  async (req, res) => {
    try {
      const { clienteNombre, clienteEmail, clienteTelefono, mensaje, productoId, productoNombre } = req.body;

      // Validación básica de email
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(clienteEmail)) {
        return res.status(400).json({ error: 'Invalid email format' });
      }

      const nuevaConsulta = {
        timestamp: new Date().toISOString(),
        clienteNombre: clienteNombre.trim(),
        clienteEmail: clienteEmail.trim().toLowerCase(),
        clienteTelefono: clienteTelefono?.trim() || '',
        productoId: productoId || '',
        productoNombre: productoNombre || '',
        mensaje: mensaje.trim(),
        estado: 'Nuevo'
      };

      await db.create(nuevaConsulta, 'consultas');
      
      res.status(201).json({ 
        message: 'Consulta creada correctamente',
        consulta: nuevaConsulta 
      });
    } catch (error) {
      console.error('❌ POST /api/consultas:', error.message);
      res.status(500).json({ error: 'Failed to create consulta' });
    }
  }
);

// ========== 📊 INFORMES ==========
app.get('/api/informes', async (req, res) => {
  try {
    const informes = await db.getAll('informes');
    res.json({ informes });
  } catch (error) {
    console.error('❌ /api/informes:', error.message);
    res.status(500).json({ error: 'Failed to fetch informes' });
  }
});

app.get('/api/informes/:year', async (req, res) => {
  try {
    const year = req.params.year;
    const informe = await db.getById(year, 'informes');
    
    if (!informe) {
      return res.status(404).json({ error: 'Informe not found' });
    }
    
    res.json(informe);
  } catch (error) {
    console.error('❌ /api/informes/:year:', error.message);
    res.status(500).json({ error: 'Failed to fetch informe' });
  }
});

// ========== 📊 ESTADÍSTICAS ==========
app.get('/api/estadisticas', async (req, res) => {
  try {
    const [artesanos, productos, consultas, proyectos] = await Promise.all([
      db.getAll('artesanos'),
      db.getAll('productos'),
      db.getAll('consultas'),
      db.getAll('proyectos')
    ]);

    const stats = {
      totalArtesanos: artesanos.length,
      totalProductos: productos.length,
      consultasNuevas: consultas.filter(c => c.estado === 'Nuevo').length,
      stockBajo: productos.filter(p => p.stock > 0 && p.stock < 5).length,
      stockAgotado: productos.filter(p => p.stock === 0).length,
      proyectosActivos: proyectos.filter(p => p.status === 'activo').length,
      proyectosCompletados: proyectos.filter(p => p.status === 'completado').length,
      totalProyectos: proyectos.length,
      recaudadoTotal: proyectos.reduce((sum, p) => sum + (p.recaudado || 0), 0)
    };

    res.json(stats);
  } catch (error) {
    console.error('❌ /api/estadisticas:', error.message);
    res.status(500).json({ error: 'Failed to fetch statistics' });
  }
});

// ========== 🛑 ERROR HANDLERS ==========
app.use((err, req, res, next) => {
  console.error('❌ UNHANDLED ERROR:', err.message);
  res.status(500).json({ 
    error: 'Internal Server Error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({ 
      error: 'API endpoint not found',
      requestedUrl: req.originalUrl
    });
  } else if (process.env.NODE_ENV !== 'production') {
    res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html'), (err) => {
      if (err) {
        res.status(404).send('<h1>404 - Página no encontrada</h1>');
      }
    });
  } else {
    res.status(404).json({ error: 'Not found' });
  }
});

// ========== 🚀 SERVIDOR LOCAL ==========
if (process.env.NODE_ENV !== 'production') {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log('\n🚀 PATAC API Server Started');
    console.log(`🌐 Local:  http://localhost:${PORT}/`);
    console.log(`📊 API:    http://localhost:${PORT}/api/artesanos`);
    console.log(`🔧 Debug:  http://localhost:${PORT}/api/debug`);
    console.log(`💚 Health: http://localhost:${PORT}/api/health`);
    console.log(`📈 Stats:  http://localhost:${PORT}/api/estadisticas\n`);
  });
}

// ⚙️ EXPORT PARA VERCEL
module.exports = app;