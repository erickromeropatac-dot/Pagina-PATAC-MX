// api/sheets-db.js - V2 FINAL OPTIMIZADA
const { google } = require('googleapis');

class SheetsDB {
  constructor(spreadsheetId) {
    this.spreadsheetId = spreadsheetId;
    this.sheets = null;
    this.auth = null;
    
    // ✅ Sistema de caché inteligente
    this.cache = new Map();
    this.cacheTimeout = 5 * 60 * 1000; // 5 minutos
    
    // ✅ Pool de conexiones reutilizables
    this.connectionPromise = null;
  }

  async connect() {
    // ✅ OPTIMIZACIÓN: Reutiliza la conexión existente
    if (this.connectionPromise) return this.connectionPromise;

    this.connectionPromise = (async () => {
      try {
        let credentials;
        let authMethod = 'unknown';

        // PRIORIDAD 1: Variables individuales (RECOMENDADO Vercel)
        if (process.env.GOOGLE_CLIENT_EMAIL && process.env.GOOGLE_PRIVATE_KEY) {
          credentials = {
            client_email: process.env.GOOGLE_CLIENT_EMAIL,
            private_key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
          };
          authMethod = 'ENV Variables (PRODUCTION)';
        }
        // PRIORIDAD 2: JSON completo
        else if (process.env.SERVICE_ACCOUNT_JSON) {
          credentials = JSON.parse(process.env.SERVICE_ACCOUNT_JSON);
          authMethod = 'SERVICE_ACCOUNT_JSON';
        }
        // PRIORIDAD 3: Archivo local (desarrollo)
        else {
          credentials = require('./service-account.json');
          authMethod = 'Local File (DEV)';
        }

        this.auth = new google.auth.GoogleAuth({
          credentials,
          scopes: ['https://www.googleapis.com/auth/spreadsheets']
        });
        
        this.sheets = google.sheets({ version: 'v4', auth: this.auth });
        console.log(`✅ Google Sheets Connected: ${authMethod}`);
        
        return { success: true, method: authMethod };
      } catch (error) {
        console.error('❌ AUTH ERROR:', error.message);
        this.connectionPromise = null; // Reset para retry
        throw new Error(`Google Sheets Auth Failed: ${error.message}`);
      }
    })();

    return this.connectionPromise;
  }

  // ✅ Normalización robusta de datos
  normalizeData(data, sheetName) {
    const normalized = { ...data };

    // Convierte strings numéricos
    const numericFields = ['edad', 'impactoEconomico', 'precio', 'stock', 
                          'metaEconomica', 'recaudado', 'ordenVisualizacion', 
                          'horasContribuidas', 'idArtesano', 'idProducto', 
                          'idProyecto', 'idVoluntario'];
    
    numericFields.forEach(field => {
      if (data[field] !== undefined && data[field] !== null && data[field] !== '') {
        normalized[field] = parseInt(data[field]) || 0;
      }
    });

    // Maneja casos especiales
    if (data.lenguaOriginaria === 'N/A' || data.lenguaOriginaria === '') {
      normalized.lenguaOriginaria = null;
    }

    // Parsea fechas si existen
    if (data.fechaInicio) normalized.fechaInicio = new Date(data.fechaInicio);
    if (data.fechaFin) normalized.fechaFin = new Date(data.fechaFin);

    // Valida URLs
    if (data.urlFoto === '') normalized.urlFoto = '/placeholder.jpg';
    if (data.urlImagenPrincipal === '') normalized.urlImagenPrincipal = '/placeholder.jpg';

    // Calcula campos derivados para proyectos
    if (sheetName === 'proyectos') {
      const recaudado = normalized.recaudado || 0;
      const meta = normalized.metaEconomica || 1;
      normalized.porcentajeAvance = Math.min(Math.round((recaudado / meta) * 100), 100);
    }

    // Marca disponibilidad de productos
    if (sheetName === 'productos') {
      normalized.disponible = normalized.stock > 0;
    }

    return normalized;
  }

  // ✅ Sistema de caché con invalidación
  getCacheKey(sheetName) {
    return `${sheetName}_data`;
  }

  setCache(sheetName, data) {
    this.cache.set(this.getCacheKey(sheetName), {
      data: data.map(item => this.normalizeData(item, sheetName)),
      timestamp: Date.now()
    });
  }

  getCache(sheetName) {
    const cached = this.cache.get(this.getCacheKey(sheetName));
    if (!cached) return null;
    
    // Invalida caché expirado
    if (Date.now() - cached.timestamp > this.cacheTimeout) {
      this.cache.delete(this.getCacheKey(sheetName));
      return null;
    }
    
    return cached.data;
  }

  invalidateCache(sheetName) {
    this.cache.delete(this.getCacheKey(sheetName));
    console.log(`🗑️ Cache invalidated: ${sheetName}`);
  }

  // 📖 LEER TODOS (con caché)
  async getAll(sheetName = 'artesanos') {
    try {
      // Retorna caché si válido
      const cached = this.getCache(sheetName);
      if (cached) {
        console.log(`📦 Cache HIT: ${sheetName} (${cached.length} records)`);
        return cached;
      }

      await this.connect();
      const response = await this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: `${sheetName}!A:Z`,
      });

      const rows = response.data.values;
      if (!rows || rows.length === 0) {
        console.log(`⚠️ Empty: ${sheetName}`);
        return [];
      }

      const headers = rows[0];
      const data = rows.slice(1).map(row => {
        const obj = {};
        headers.forEach((header, index) => {
          obj[header] = row[index] || null;
        });
        return obj;
      });

      this.setCache(sheetName, data);
      console.log(`✅ Fetched: ${sheetName} (${data.length} records)`);
      return this.getCache(sheetName);
      
    } catch (error) {
      console.error(`❌ getAll(${sheetName}):`, error.message);
      throw new Error(`Failed to fetch ${sheetName}: ${error.message}`);
    }
  }

  // 🔍 BUSCAR POR ID
  async getById(id, sheetName = 'artesanos') {
    try {
      const all = await this.getAll(sheetName);
      
      const idFieldMap = {
        'artesanos': 'idArtesano',
        'productos': 'idProducto',
        'proyectos': 'idProyecto',
        'voluntarios': 'idVoluntario',
        'articulosBlog': 'idArticulo',
        'productos_imagenes': 'idImagen',
        'proyectos_imagenes': 'idImagen',
        'informes': 'año'
      };
      
      const idField = idFieldMap[sheetName] || 'id';
      
      const found = all.find(item => 
        String(item[idField]).trim() === String(id).trim()
      );
      
      if (!found) {
        console.log(`⚠️ Not found: ${sheetName}#${id}`);
        return null;
      }
      
      console.log(`✅ Found: ${sheetName}#${id}`);
      return found;
      
    } catch (error) {
      console.error(`❌ getById(${id}, ${sheetName}):`, error.message);
      throw error;
    }
  }

  // 🔍 BUSCAR POR RELACIÓN
  async getByRelationId(relationId, relationField, sheetName) {
    try {
      const all = await this.getAll(sheetName);
      const filtered = all.filter(item => 
        String(item[relationField]) === String(relationId)
      );
      
      // Ordena por ordenVisualizacion si existe
      if (filtered.length > 0 && filtered[0].ordenVisualizacion !== undefined) {
        filtered.sort((a, b) => a.ordenVisualizacion - b.ordenVisualizacion);
      }
      
      console.log(`✅ Found ${filtered.length} related in ${sheetName}`);
      return filtered;
      
    } catch (error) {
      console.error(`❌ getByRelationId(${relationId}, ${sheetName}):`, error.message);
      throw error;
    }
  }

  // ➕ CREAR REGISTRO
  async create(data, sheetName = 'artesanos') {
    try {
      await this.connect();
      
      const headersResponse = await this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: `${sheetName}!A1:Z1`,
      });
      const headers = headersResponse.data.values[0];

      const row = headers.map(header => {
        const value = data[header];
        if (typeof value === 'object' && value !== null) {
          return JSON.stringify(value);
        }
        return value !== undefined ? String(value) : '';
      });

      await this.sheets.spreadsheets.values.append({
        spreadsheetId: this.spreadsheetId,
        range: `${sheetName}!A:A`,
        valueInputOption: 'RAW',
        resource: { values: [row] },
      });

      this.invalidateCache(sheetName);
      console.log(`✅ Created in ${sheetName}`);
      return data;
      
    } catch (error) {
      console.error(`❌ create(${sheetName}):`, error.message);
      throw error;
    }
  }

  // ✏️ ACTUALIZAR REGISTRO
  async update(id, updates, sheetName = 'artesanos') {
    try {
      await this.connect();
      
      const idFieldMap = {
        'artesanos': 'idArtesano',
        'productos': 'idProducto',
        'proyectos': 'idProyecto',
        'voluntarios': 'idVoluntario',
        'consultas': 'timestamp'
      };
      
      const idField = idFieldMap[sheetName] || 'id';
      const all = await this.getAll(sheetName);
      const recordIndex = all.findIndex(item => String(item[idField]) === String(id));
      
      if (recordIndex === -1) {
        throw new Error(`Record ${id} not found in ${sheetName}`);
      }

      const headersResponse = await this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: `${sheetName}!A1:Z1`,
      });
      const headers = headersResponse.data.values[0];

      const rowIndex = recordIndex + 2;
      const range = `${sheetName}!A${rowIndex}:Z${rowIndex}`;
      const currentRow = all[recordIndex];
      
      const updatedRow = headers.map(header => 
        updates[header] !== undefined ? String(updates[header]) : String(currentRow[header] || '')
      );

      await this.sheets.spreadsheets.values.update({
        spreadsheetId: this.spreadsheetId,
        range,
        valueInputOption: 'RAW',
        resource: { values: [updatedRow] },
      });

      this.invalidateCache(sheetName);
      console.log(`✅ Updated ${sheetName}#${id}`);
      return { ...currentRow, ...updates };
      
    } catch (error) {
      console.error(`❌ update(${id}, ${sheetName}):`, error.message);
      throw error;
    }
  }

  // 🗑️ ELIMINAR REGISTRO
  async delete(id, sheetName = 'artesanos') {
    try {
      await this.connect();
      
      const idFieldMap = {
        'artesanos': 'idArtesano',
        'productos': 'idProducto',
        'proyectos': 'idProyecto'
      };
      
      const idField = idFieldMap[sheetName] || 'id';
      const all = await this.getAll(sheetName);
      const recordIndex = all.findIndex(item => String(item[idField]) === String(id));
      
      if (recordIndex === -1) {
        throw new Error(`Record ${id} not found in ${sheetName}`);
      }

      const rowIndex = recordIndex + 2;
      
      // Obtiene sheetId dinámicamente
      const metadata = await this.sheets.spreadsheets.get({
        spreadsheetId: this.spreadsheetId
      });
      
      const sheet = metadata.data.sheets.find(s => 
        s.properties.title === sheetName
      );
      
      if (!sheet) {
        throw new Error(`Sheet ${sheetName} not found`);
      }

      await this.sheets.spreadsheets.batchUpdate({
        spreadsheetId: this.spreadsheetId,
        resource: {
          requests: [{
            deleteDimension: {
              range: {
                sheetId: sheet.properties.sheetId,
                dimension: 'ROWS',
                startIndex: rowIndex - 1,
                endIndex: rowIndex
              }
            }
          }]
        }
      });

      this.invalidateCache(sheetName);
      console.log(`✅ Deleted ${sheetName}#${id}`);
      return true;
      
    } catch (error) {
      console.error(`❌ delete(${id}, ${sheetName}):`, error.message);
      throw error;
    }
  }

  // 🔧 TEST DE CONEXIÓN
  async testConnection() {
    try {
      const connectionInfo = await this.connect();
      const testResponse = await this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: 'artesanos!A1:B1',
      });

      return {
        success: true,
        method: connectionInfo.method,
        spreadsheetId: this.spreadsheetId,
        testRead: testResponse.data.values ? 'OK' : 'FAILED',
        cacheSize: this.cache.size,
        cacheKeys: Array.from(this.cache.keys()),
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
        timestamp: new Date().toISOString()
      };
    }
  }
}

module.exports = SheetsDB;