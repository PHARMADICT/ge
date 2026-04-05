/**
 * Expiry Tracker v6.0.0 - AMMOOS READY
 * Advanced PWA for pharmacy expiry tracking with Ammoos integration
 * Features: Multi-ID matching, Warehouse returns, Serial/AMS tracking, Structured bulk import
 * By VYSAKH
 */

// ========================================
// CONFIGURATION
// ========================================
const CONFIG = {
  DB_NAME: 'ExpiryTrackerDB',
  DB_VERSION: 2,  // UPGRADED for new schema
  EXPIRY_SOON_DAYS: 90,
  RETURN_WINDOW_DAYS: 180  // Products returnable if expiring within 180 days
};

// ========================================
// STATE
// ========================================
const State = {
  db: null,
  masterIndex: new Map(),  // Master products by GTIN
  rmsIndex: new Map(),     // Master products by RMS code
  amsIndex: new Map(),     // Inventory by AMS number
  serialIndex: new Map(),  // Inventory by Serial number
  companyCodeIndex: new Map(),  // Master products by Company Barcode
  scannerActive: false,
  html5QrCode: null,
  cameras: [],
  currentCamera: 0,
  currentFilter: 'all',
  searchQuery: '',
  bulkProcessing: false
};

// ========================================
// DATABASE - UPGRADED SCHEMA
// ========================================
const DB = {
  async init() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(CONFIG.DB_NAME, CONFIG.DB_VERSION);
      
      request.onerror = () => reject(request.error);
      
      request.onsuccess = () => {
        State.db = request.result;
        resolve();
      };
      
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        const oldVersion = e.oldVersion;
        
        // STORE 1: master_products (The "What" - Product Information)
        if (!db.objectStoreNames.contains('master_products')) {
          const store = db.createObjectStore('master_products', { keyPath: 'gtin' });
          store.createIndex('name', 'name', { unique: false });
          store.createIndex('rms_code', 'rms_code', { unique: false });
          store.createIndex('company_barcode', 'company_barcode', { unique: false });
          store.createIndex('manufacturer', 'manufacturer', { unique: false });
        }
        
        // STORE 2: inventory_items (The "Which One" - Specific Items)
        if (!db.objectStoreNames.contains('inventory_items')) {
          const store = db.createObjectStore('inventory_items', { keyPath: 'id', autoIncrement: true });
          store.createIndex('gtin', 'gtin', { unique: false });
          store.createIndex('barcode', 'barcode', { unique: false });
          store.createIndex('batch_number', 'batch_number', { unique: false });
          store.createIndex('serial_number', 'serial_number', { unique: true });
          store.createIndex('ams_number', 'ams_number', { unique: false });
          store.createIndex('expiry_date', 'expiry_date', { unique: false });
          store.createIndex('timestamp', 'timestamp', { unique: false });
        }
        
        // MIGRATION: If upgrading from v1, migrate old data
        if (oldVersion < 2) {
          console.log('Migrating from old schema to v2...');
          // We'll handle this in the success callback
          const transaction = e.target.transaction;
          
          if (db.objectStoreNames.contains('history')) {
            const oldHistory = transaction.objectStore('history');
            const newInventory = transaction.objectStore('inventory_items');
            
            oldHistory.openCursor().onsuccess = (event) => {
              const cursor = event.target.result;
              if (cursor) {
                const oldItem = cursor.value;
                const newItem = {
                  gtin: oldItem.gtin,
                  barcode: oldItem.raw || oldItem.gtin,
                  product_name: oldItem.name,
                  batch_number: oldItem.batch || '',
                  expiry_date: oldItem.expiryISO || '',
                  serial_number: oldItem.serial || '',
                  ams_number: '',  // Will be filled manually
                  quantity: oldItem.qty || 1,
                  supplier: oldItem.supplier || '',
                  returnable: oldItem.returnable || '',
                  timestamp: oldItem.timestamp,
                  source: 'migration'
                };
                newInventory.add(newItem);
                cursor.continue();
              }
            };
          }
        }
      };
    });
  },
  
  // ========================================
  // MASTER PRODUCTS OPERATIONS
  // ========================================
  async addMasterProduct(product) {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('master_products', 'readwrite');
      const store = tx.objectStore('master_products');
      const request = store.put(product);  // Use put to update if exists
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  
  async getMasterProduct(gtin) {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('master_products', 'readonly');
      const store = tx.objectStore('master_products');
      const request = store.get(gtin);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  
  async getAllMasterProducts() {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('master_products', 'readonly');
      const store = tx.objectStore('master_products');
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  
  async clearMasterProducts() {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('master_products', 'readwrite');
      const store = tx.objectStore('master_products');
      const request = store.clear();
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  },
  
  // ========================================
  // INVENTORY ITEMS OPERATIONS
  // ========================================
  async addInventoryItem(item) {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('inventory_items', 'readwrite');
      const store = tx.objectStore('inventory_items');
      const request = store.add(item);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  
  async updateInventoryItem(item) {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('inventory_items', 'readwrite');
      const store = tx.objectStore('inventory_items');
      const request = store.put(item);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  },
  
  async getInventoryItem(id) {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('inventory_items', 'readonly');
      const store = tx.objectStore('inventory_items');
      const request = store.get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  
  async getAllInventoryItems() {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('inventory_items', 'readonly');
      const store = tx.objectStore('inventory_items');
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  
  async getItemBySerial(serial) {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('inventory_items', 'readonly');
      const store = tx.objectStore('inventory_items');
      const index = store.index('serial_number');
      const request = index.get(serial);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  
  async getItemsByAMS(amsNumber) {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('inventory_items', 'readonly');
      const store = tx.objectStore('inventory_items');
      const index = store.index('ams_number');
      const request = index.getAll(amsNumber);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  
  async deleteInventoryItem(id) {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('inventory_items', 'readwrite');
      const store = tx.objectStore('inventory_items');
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  },
  
  async clearInventoryItems() {
    return new Promise((resolve, reject) => {
      const tx = State.db.transaction('inventory_items', 'readwrite');
      const store = tx.objectStore('inventory_items');
      const request = store.clear();
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
};

// ========================================
// GS1 PARSING (Enhanced)
// ========================================
function parseGS1(code) {
  const result = {
    raw: code,
    gtin: null,
    expiry: null,
    expiryISO: null,
    expiryDisplay: null,
    batch: null,
    serial: null
  };
  
  if (!code) return result;
  
  code = String(code).trim();
  
  // Pattern 1: Simple digits (EAN/UPC)
  if (/^\d{5,14}$/.test(code)) {
    const digits = code.replace(/\D/g, '');
    if (digits.length >= 5 && digits.length <= 14) {
      result.gtin = digits.padStart(14, '0');
    }
    return result;
  }
  
  // Pattern 2: GS1 with Application Identifiers
  // GTIN (01)
  const gtinMatch = code.match(/\(01\)(\d{14})|01(\d{14})/);
  if (gtinMatch) {
    result.gtin = gtinMatch[1] || gtinMatch[2];
  }
  
  // Expiry (17)
  const expiryMatch = code.match(/\(17\)(\d{6})|17(\d{6})/);
  if (expiryMatch) {
    const yymmdd = expiryMatch[1] || expiryMatch[2];
    result.expiry = yymmdd;
    
    const yy = parseInt(yymmdd.substring(0, 2));
    const mm = parseInt(yymmdd.substring(2, 4));
    let dd = parseInt(yymmdd.substring(4, 6));
    
    const year = 2000 + yy;
    if (dd === 0) dd = new Date(year, mm, 0).getDate();
    
    result.expiryISO = `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    result.expiryDisplay = `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${year}`;
  }
  
  // Batch (10)
  const batchMatch = code.match(/\(10\)([^\(]+)|10([A-Za-z0-9]+)/);
  if (batchMatch) {
    result.batch = (batchMatch[1] || batchMatch[2] || '').trim();
  }
  
  // Serial (21)
  const serialMatch = code.match(/\(21\)([^\(]+)|21([A-Za-z0-9]+)/);
  if (serialMatch) {
    result.serial = (serialMatch[1] || serialMatch[2] || '').trim();
  }
  
  return result;
}

function getExpiryStatus(expiryISO) {
  if (!expiryISO) return 'unknown';
  
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const expiry = new Date(expiryISO);
  expiry.setHours(0, 0, 0, 0);
  
  const diffDays = Math.floor((expiry - today) / (1000 * 60 * 60 * 24));
  
  if (diffDays < 0) return 'expired';
  if (diffDays <= CONFIG.EXPIRY_SOON_DAYS) return 'expiring';
  return 'ok';
}

function calculateDaysToExpiry(expiryISO) {
  if (!expiryISO) return null;
  
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const expiry = new Date(expiryISO);
  expiry.setHours(0, 0, 0, 0);
  
  return Math.floor((expiry - today) / (1000 * 60 * 60 * 24));
}

// ========================================
// MULTI-IDENTIFIER MATCHING ENGINE
// ========================================
async function buildAllIndexes() {
  const masterProducts = await DB.getAllMasterProducts();
  const inventoryItems = await DB.getAllInventoryItems();
  
  // Clear all indexes
  State.masterIndex.clear();
  State.rmsIndex.clear();
  State.companyCodeIndex.clear();
  State.amsIndex.clear();
  State.serialIndex.clear();
  
  // Build master product indexes
  for (const product of masterProducts) {
    if (product.gtin) {
      State.masterIndex.set(product.gtin, product);
      
      // Also index GTIN-14 and GTIN-13 variants
      const gtin14 = product.gtin.padStart(14, '0');
      State.masterIndex.set(gtin14, product);
      
      if (gtin14.startsWith('0')) {
        State.masterIndex.set(gtin14.slice(1), product);
      }
      
      // Last 8 digits fallback
      if (product.gtin.length >= 8) {
        const last8 = product.gtin.slice(-8);
        if (!State.masterIndex.has(last8)) {
          State.masterIndex.set(last8, product);
        }
      }
    }
    
    if (product.rms_code) {
      State.rmsIndex.set(product.rms_code, product);
    }
    
    if (product.company_barcode) {
      State.companyCodeIndex.set(product.company_barcode, product);
    }
  }
  
  // Build inventory indexes
  for (const item of inventoryItems) {
    if (item.serial_number) {
      State.serialIndex.set(item.serial_number, item);
    }
    
    if (item.ams_number) {
      const existing = State.amsIndex.get(item.ams_number) || [];
      existing.push(item);
      State.amsIndex.set(item.ams_number, existing);
    }
  }
  
  console.log('Indexes built:', {
    master: State.masterIndex.size,
    rms: State.rmsIndex.size,
    company: State.companyCodeIndex.size,
    ams: State.amsIndex.size,
    serial: State.serialIndex.size
  });
}

/**
 * CRITICAL FUNCTION: Multi-Identifier Product Matching
 * Priority Chain:
 * 1. Serial Number (Unique to specific item)
 * 2. AMS Number (Ammoos internal code)
 * 3. RMS Code (Pharmacy internal code)
 * 4. Company Barcode (Manufacturer code)
 * 5. GTIN (Standard barcode)
 * 6. Partial GTIN (Last 8 digits)
 * 7. API Lookup (External databases)
 * 8. Manual Entry (User fills in)
 */
async function findProductByIdentifier(input) {
  if (!input) return { product: null, source: 'none', confidence: 0 };
  
  input = String(input).trim();
  
  // PRIORITY 1: Serial Number (100% confidence - unique item)
  if (State.serialIndex.has(input)) {
    const item = State.serialIndex.get(input);
    const product = State.masterIndex.get(item.gtin);
    return {
      product: product || { name: item.product_name, gtin: item.gtin },
      inventoryItem: item,
      source: 'serial',
      confidence: 100
    };
  }
  
  // PRIORITY 2: AMS Number (95% confidence - Ammoos specific)
  if (State.amsIndex.has(input)) {
    const items = State.amsIndex.get(input);
    if (items && items.length > 0) {
      const item = items[0];  // Take first if multiple
      const product = State.masterIndex.get(item.gtin);
      return {
        product: product || { name: item.product_name, gtin: item.gtin },
        inventoryItem: item,
        source: 'ams',
        confidence: 95
      };
    }
  }
  
  // PRIORITY 3: RMS Code (90% confidence - internal code)
  if (State.rmsIndex.has(input)) {
    return {
      product: State.rmsIndex.get(input),
      inventoryItem: null,
      source: 'rms',
      confidence: 90
    };
  }
  
  // PRIORITY 4: Company Barcode (85% confidence - manufacturer code)
  if (State.companyCodeIndex.has(input)) {
    return {
      product: State.companyCodeIndex.get(input),
      inventoryItem: null,
      source: 'company_barcode',
      confidence: 85
    };
  }
  
  // PRIORITY 5: GTIN Exact Match (80% confidence)
  const parsed = parseGS1(input);
  if (parsed.gtin && State.masterIndex.has(parsed.gtin)) {
    return {
      product: State.masterIndex.get(parsed.gtin),
      inventoryItem: null,
      source: 'gtin',
      confidence: 80,
      gs1Data: parsed
    };
  }
  
  // PRIORITY 6: GTIN Variants (75% confidence)
  if (parsed.gtin) {
    // Try GTIN-14
    const gtin14 = parsed.gtin.padStart(14, '0');
    if (State.masterIndex.has(gtin14)) {
      return {
        product: State.masterIndex.get(gtin14),
        inventoryItem: null,
        source: 'gtin_14',
        confidence: 75,
        gs1Data: parsed
      };
    }
    
    // Try GTIN-13
    if (gtin14.startsWith('0')) {
      const gtin13 = gtin14.slice(1);
      if (State.masterIndex.has(gtin13)) {
        return {
          product: State.masterIndex.get(gtin13),
          inventoryItem: null,
          source: 'gtin_13',
          confidence: 75,
          gs1Data: parsed
        };
      }
    }
  }
  
  // PRIORITY 7: Partial GTIN (Last 8 digits) (60% confidence)
  if (parsed.gtin && parsed.gtin.length >= 8) {
    const last8 = parsed.gtin.slice(-8);
    if (State.masterIndex.has(last8)) {
      return {
        product: State.masterIndex.get(last8),
        inventoryItem: null,
        source: 'gtin_partial',
        confidence: 60,
        gs1Data: parsed
      };
    }
  }
  
  // PRIORITY 8: API Lookup (if not in bulk mode) (50% confidence)
  if (!State.bulkProcessing && parsed.gtin) {
    const apiProduct = await apiLookup(parsed.gtin);
    if (apiProduct) {
      return {
        product: apiProduct,
        inventoryItem: null,
        source: 'api',
        confidence: 50,
        gs1Data: parsed
      };
    }
  }
  
  // PRIORITY 9: Not Found (0% confidence)
  return {
    product: null,
    inventoryItem: null,
    source: 'not_found',
    confidence: 0,
    gs1Data: parsed
  };
}

// ========================================
// API LOOKUPS (Fallback)
// ========================================
async function apiLookup(gtin) {
  // Try Brocade first (pharma-specific)
  let product = await lookupBrocade(gtin);
  if (product) return product;
  
  // Try OpenFoodFacts
  product = await lookupOpenFoodFacts(gtin);
  if (product) return product;
  
  // Try UPC Item DB
  product = await lookupUPCItemDB(gtin);
  if (product) return product;
  
  return null;
}

async function lookupBrocade(gtin) {
  try {
    const response = await fetch(`https://api.brocade.io/product/${gtin}`);
    if (!response.ok) return null;
    
    const data = await response.json();
    return {
      gtin: gtin,
      name: data.product_name,
      manufacturer: data.manufacturer,
      category: data.category,
      source: 'brocade'
    };
  } catch (error) {
    console.error('Brocade API error:', error);
    return null;
  }
}

async function lookupOpenFoodFacts(gtin) {
  try {
    const response = await fetch(`https://world.openfoodfacts.org/api/v0/product/${gtin}.json`);
    if (!response.ok) return null;
    
    const data = await response.json();
    if (data.status !== 1) return null;
    
    return {
      gtin: gtin,
      name: data.product.product_name,
      manufacturer: data.product.brands,
      category: data.product.categories,
      source: 'openfoodfacts'
    };
  } catch (error) {
    console.error('OpenFoodFacts API error:', error);
    return null;
  }
}

async function lookupUPCItemDB(gtin) {
  try {
    const response = await fetch(`https://api.upcitemdb.com/prod/trial/lookup?upc=${gtin}`);
    if (!response.ok) return null;
    
    const data = await response.json();
    if (!data.items || data.items.length === 0) return null;
    
    const item = data.items[0];
    return {
      gtin: gtin,
      name: item.title,
      manufacturer: item.brand,
      category: item.category,
      source: 'upcitemdb'
    };
  } catch (error) {
    console.error('UPCItemDB API error:', error);
    return null;
  }
}

// ========================================
// RETURN POLICY LOGIC
// ========================================
function isReturnable(expiryISO, supplier) {
  if (!expiryISO) return 'UNKNOWN';
  
  const daysToExpiry = calculateDaysToExpiry(expiryISO);
  
  // Already expired more than 3 months ago → not returnable
  if (daysToExpiry < -90) return 'NO';
  
  // Expiring within return window → returnable
  if (daysToExpiry <= CONFIG.RETURN_WINDOW_DAYS) return 'YES';
  
  // More than 6 months away → not urgent
  return 'NO';
}

// ========================================
// PROCESS BARCODE (Enhanced)
// ========================================
async function processBarcode(code) {
  if (!code || !code.trim()) return;
  
  code = code.trim();
  console.log('Processing:', code);
  
  // Use multi-identifier matching
  const match = await findProductByIdentifier(code);
  
  console.log('Match result:', match);
  
  if (match.confidence === 0) {
    showToast('Product not found - please enter manually', 'warning');
    // TODO: Show manual entry modal
    return;
  }
  
  // Extract GS1 data if available
  const gs1Data = match.gs1Data || parseGS1(code);
  
  // Determine if this is a new inventory item or existing
  if (match.inventoryItem) {
    // Existing item found by serial/AMS - just update quantity
    match.inventoryItem.quantity = (match.inventoryItem.quantity || 1) + 1;
    await DB.updateInventoryItem(match.inventoryItem);
    showToast(`Updated: ${match.product.name}`, 'success');
  } else {
    // New inventory item - create entry
    const entry = {
      gtin: match.product.gtin,
      barcode: code,
      product_name: match.product.name,
      batch_number: gs1Data.batch || '',
      expiry_date: gs1Data.expiryISO || '',
      serial_number: gs1Data.serial || '',
      ams_number: '',  // Will be filled manually or from Ammoos import
      quantity: 1,
      supplier: match.product.supplier || '',
      manufacturer: match.product.manufacturer || '',
      returnable: isReturnable(gs1Data.expiryISO, match.product.supplier),
      timestamp: Date.now(),
      source: match.source,
      confidence: match.confidence
    };
    
    const id = await DB.addInventoryItem(entry);
    console.log('Saved inventory item ID:', id);
    
    // Update indexes
    if (entry.serial_number) {
      State.serialIndex.set(entry.serial_number, entry);
    }
    
    showToast(`Added: ${entry.product_name} (${match.source})`, 'success');
  }
  
  haptic('success');
  
  // Refresh UI
  await refreshAll();
  
  // Clear input
  const input = document.getElementById('barcodeInput');
  if (input) input.value = '';
}

// ========================================
// BULK PASTE (Enhanced - Structured Data Support)
// ========================================
function parseBulkInput(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0);
  
  if (lines.length === 0) return [];
  
  // Check if first line looks like a header (contains tabs or common field names)
  const firstLine = lines[0].toLowerCase();
  const hasHeader = firstLine.includes('\t') || 
                    firstLine.includes('barcode') ||
                    firstLine.includes('batch') ||
                    firstLine.includes('expiry');
  
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const items = [];
  
  for (const line of dataLines) {
    // Check if line contains tabs (structured data from Ammoos)
    if (line.includes('\t')) {
      const fields = line.split('\t');
      
      // Expected format: Barcode \t Batch \t Expiry \t Supplier \t AMS \t Returnable
      items.push({
        barcode: fields[0] || '',
        batch: fields[1] || '',
        expiry: fields[2] || '',
        supplier: fields[3] || '',
        ams_number: fields[4] || '',
        returnable: fields[5] || ''
      });
    }
    // Check if line contains commas
    else if (line.includes(',')) {
      const parts = line.split(',').map(p => p.trim());
      parts.forEach(part => {
        if (part) items.push({ barcode: part });
      });
    }
    // Check if line contains semicolons
    else if (line.includes(';')) {
      const parts = line.split(';').map(p => p.trim());
      parts.forEach(part => {
        if (part) items.push({ barcode: part });
      });
    }
    // Plain barcode per line
    else {
      items.push({ barcode: line });
    }
  }
  
  return items;
}

async function processBulkBarcodes(inputText) {
  const items = parseBulkInput(inputText);
  
  if (items.length === 0) {
    showToast('No barcodes found', 'warning');
    return;
  }
  
  if (items.length > 10000) {
    showToast('Maximum 10,000 items at once', 'error');
    return;
  }
  
  // Set bulk processing mode
  State.bulkProcessing = true;
  
  // Show progress
  const progressDiv = document.getElementById('bulkProgress');
  progressDiv.classList.add('show');
  
  const results = {
    total: items.length,
    success: 0,
    failed: 0,
    failedItems: []
  };
  
  // Process in batches
  const BATCH_SIZE = 50;
  
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const batch = items.slice(i, i + BATCH_SIZE);
    
    for (const item of batch) {
      try {
        // Find product
        const match = await findProductByIdentifier(item.barcode);
        
        if (match.confidence > 0) {
          const gs1Data = match.gs1Data || parseGS1(item.barcode);
          
          // Create inventory entry
          const entry = {
            gtin: match.product.gtin,
            barcode: item.barcode,
            product_name: match.product.name,
            batch_number: item.batch || gs1Data.batch || '',
            expiry_date: item.expiry || gs1Data.expiryISO || '',
            serial_number: gs1Data.serial || '',
            ams_number: item.ams_number || '',
            quantity: 1,
            supplier: item.supplier || match.product.supplier || '',
            manufacturer: match.product.manufacturer || '',
            returnable: item.returnable || isReturnable(item.expiry || gs1Data.expiryISO, match.product.supplier),
            timestamp: Date.now(),
            source: 'bulk_' + match.source,
            confidence: match.confidence
          };
          
          await DB.addInventoryItem(entry);
          results.success++;
        } else {
          results.failed++;
          results.failedItems.push({
            barcode: item.barcode,
            reason: 'Product not found in database'
          });
        }
      } catch (error) {
        results.failed++;
        results.failedItems.push({
          barcode: item.barcode,
          reason: error.message
        });
      }
    }
    
    // Update progress
    const progress = Math.round(((i + batch.length) / items.length) * 100);
    updateBulkProgress(progress, i + batch.length, items.length);
    
    // Yield to UI
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  
  // Disable bulk mode
  State.bulkProcessing = false;
  
  // Rebuild indexes
  await buildAllIndexes();
  
  // Show results
  showBulkResults(results);
  
  // Refresh UI
  await refreshAll();
}

// ========================================
// WAREHOUSE RETURN EXPORT (NEW)
// ========================================
async function exportWarehouseReturn() {
  const allItems = await DB.getAllInventoryItems();
  
  // Filter for returnable items only
  const returnableItems = allItems.filter(item => {
    return item.returnable === 'YES' || 
           (item.expiry_date && isReturnable(item.expiry_date) === 'YES');
  });
  
  if (returnableItems.length === 0) {
    showToast('No returnable items to export', 'warning');
    return;
  }
  
  // Generate CSV in exact warehouse format
  const csv = generateWarehouseReturnCSV(returnableItems);
  
  // Download
  const timestamp = new Date().toISOString().split('T')[0];
  const filename = `warehouse_return_${timestamp}.csv`;
  downloadFile(csv, filename);
  
  showToast(`Exported ${returnableItems.length} returnable items`, 'success');
}

function generateWarehouseReturnCSV(items) {
  // EXACT format required by warehouse
  const headers = [
    'SERIAL_NUMBER',
    'BARCODE',
    'AMS_NUMBER',
    'PRODUCT_NAME',
    'GTIN',
    'BATCH_NUMBER',
    'QUANTITY',
    'EXPIRY_DATE',
    'SUPPLIER',
    'RETURNABLE'
  ];
  
  const rows = [headers.join(',')];
  
  for (const item of items) {
    const row = [
      escapeCSV(item.serial_number || ''),
      escapeCSV(item.barcode || ''),
      escapeCSV(item.ams_number || ''),
      escapeCSV(item.product_name || ''),
      escapeCSV(item.gtin || ''),
      escapeCSV(item.batch_number || ''),
      item.quantity || 1,
      formatDateDDMMYYYY(item.expiry_date),
      escapeCSV(item.supplier || ''),
      item.returnable || 'UNKNOWN'
    ];
    
    rows.push(row.join(','));
  }
  
  return rows.join('\n');
}

function escapeCSV(value) {
  if (!value) return '';
  value = String(value);
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    value = '"' + value.replace(/"/g, '""') + '"';
  }
  return value;
}

function formatDateDDMMYYYY(date) {
  if (!date) return '';
  const d = new Date(date);
  if (isNaN(d.getTime())) return date;  // Return as-is if invalid
  
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  
  return `${day}/${month}/${year}`;
}

// ========================================
// REGULAR EXPORT (All Data)
// ========================================
async function exportData() {
  const allItems = await DB.getAllInventoryItems();
  
  if (allItems.length === 0) {
    showToast('No items to export', 'warning');
    return;
  }
  
  const csv = generateStandardCSV(allItems);
  
  const timestamp = new Date().toISOString().split('T')[0];
  const filename = `expiry_export_${timestamp}.csv`;
  downloadFile(csv, filename);
  
  showToast(`Exported ${allItems.length} items`, 'success');
}

function generateStandardCSV(items) {
  const headers = [
    'GTIN',
    'PRODUCT_NAME',
    'BARCODE',
    'BATCH_NUMBER',
    'EXPIRY_DATE',
    'SERIAL_NUMBER',
    'AMS_NUMBER',
    'QUANTITY',
    'SUPPLIER',
    'MANUFACTURER',
    'RETURNABLE',
    'SCANNED_DATE',
    'DAYS_TO_EXPIRY',
    'STATUS'
  ];
  
  const rows = [headers.join(',')];
  
  for (const item of items) {
    const daysToExpiry = calculateDaysToExpiry(item.expiry_date);
    const status = getExpiryStatus(item.expiry_date);
    
    const row = [
      escapeCSV(item.gtin),
      escapeCSV(item.product_name),
      escapeCSV(item.barcode),
      escapeCSV(item.batch_number),
      formatDateDDMMYYYY(item.expiry_date),
      escapeCSV(item.serial_number),
      escapeCSV(item.ams_number),
      item.quantity || 1,
      escapeCSV(item.supplier),
      escapeCSV(item.manufacturer),
      item.returnable || 'UNKNOWN',
      formatDateDDMMYYYY(new Date(item.timestamp)),
      daysToExpiry !== null ? daysToExpiry : '',
      status
    ];
    
    rows.push(row.join(','));
  }
  
  return rows.join('\n');
}

function downloadFile(content, filename) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  
  URL.revokeObjectURL(url);
}

// ========================================
// UI HELPERS
// ========================================
function updateBulkProgress(percent, current, total) {
  const bar = document.getElementById('bulkProgressBar');
  const text = document.getElementById('bulkProgressText');
  
  if (bar) bar.style.width = `${percent}%`;
  if (text) text.textContent = `Processing ${current} of ${total}...`;
}

function showBulkResults(results) {
  const container = document.getElementById('bulkResults');
  if (!container) return;
  
  let html = `
    <div class="bulk-results-card">
      <div class="bulk-results-header">
        <div class="bulk-results-title">✅ Bulk Import Complete</div>
      </div>
      
      <div class="bulk-results-stats">
        <div class="bulk-stat success">
          <div class="bulk-stat-value">${results.success}</div>
          <div class="bulk-stat-label">Success</div>
        </div>
        <div class="bulk-stat failed">
          <div class="bulk-stat-value">${results.failed}</div>
          <div class="bulk-stat-label">Failed</div>
        </div>
        <div class="bulk-stat total">
          <div class="bulk-stat-value">${results.total}</div>
          <div class="bulk-stat-label">Total</div>
        </div>
      </div>
  `;
  
  if (results.failedItems.length > 0) {
    html += `
      <div class="bulk-failed-list">
        <div class="bulk-failed-title">❌ Failed Items (${results.failedItems.length})</div>
    `;
    
    const maxShow = 10;
    const itemsToShow = results.failedItems.slice(0, maxShow);
    
    for (const item of itemsToShow) {
      html += `
        <div class="bulk-failed-item">
          <code>${item.barcode}</code>
          <span>${item.reason}</span>
        </div>
      `;
    }
    
    if (results.failedItems.length > maxShow) {
      html += `
        <div class="bulk-more">
          ... and ${results.failedItems.length - maxShow} more
        </div>
      `;
    }
    
    html += `</div>`;
  }
  
  html += `</div>`;
  
  container.innerHTML = html;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  const icon = {
    success: '✅',
    error: '❌',
    warning: '⚠️',
    info: 'ℹ️'
  }[type] || 'ℹ️';
  
  toast.innerHTML = `<span>${icon}</span> ${message}`;
  
  container.appendChild(toast);
  
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

function haptic(type = 'light') {
  if ('vibrate' in navigator) {
    const patterns = {
      light: [10],
      success: [10, 50, 10],
      error: [20, 100, 20]
    };
    navigator.vibrate(patterns[type] || patterns.light);
  }
}

async function refreshAll() {
  await loadRecentItems();
  await updateStats();
  await updateMasterCount();
}

async function loadRecentItems() {
  const items = await DB.getAllInventoryItems();
  
  // Sort by timestamp descending
  items.sort((a, b) => b.timestamp - a.timestamp);
  
  // Take most recent 20
  const recent = items.slice(0, 20);
  
  const container = document.getElementById('recentItems');
  if (!container) return;
  
  if (recent.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">📦</div>
        <div class="empty-title">No items yet</div>
        <div class="empty-text">Scan, paste, or bulk import to start</div>
      </div>
    `;
    return;
  }
  
  let html = '';
  for (const item of recent) {
    const status = getExpiryStatus(item.expiry_date);
    const statusClass = status === 'expired' ? 'expired' : status === 'expiring' ? 'expiring' : 'ok';
    
    html += `
      <div class="item-card ${statusClass}">
        <div class="item-header">
          <div class="item-name">${item.product_name}</div>
          <div class="item-expiry-badge">${formatDateDDMMYYYY(item.expiry_date) || 'No expiry'}</div>
        </div>
        <div class="item-details">
          <div class="item-detail">
            <span class="item-detail-label">GTIN:</span>
            <span class="item-detail-value">${item.gtin || '-'}</span>
          </div>
          <div class="item-detail">
            <span class="item-detail-label">Batch:</span>
            <span class="item-detail-value">${item.batch_number || '-'}</span>
          </div>
          <div class="item-detail">
            <span class="item-detail-label">AMS:</span>
            <span class="item-detail-value">${item.ams_number || '-'}</span>
          </div>
          <div class="item-detail">
            <span class="item-detail-label">Serial:</span>
            <span class="item-detail-value">${item.serial_number || '-'}</span>
          </div>
        </div>
        <div class="item-actions">
          <button class="item-action-btn edit" onclick="editItem(${item.id})">
            <span>✏️</span> Edit
          </button>
          <button class="item-action-btn delete" onclick="deleteItem(${item.id})">
            <span>🗑️</span> Delete
          </button>
        </div>
      </div>
    `;
  }
  
  container.innerHTML = html;
}

async function updateStats() {
  const items = await DB.getAllInventoryItems();
  
  let expired = 0, expiring = 0, ok = 0;
  
  for (const item of items) {
    const status = getExpiryStatus(item.expiry_date);
    if (status === 'expired') expired++;
    else if (status === 'expiring') expiring++;
    else if (status === 'ok') ok++;
  }
  
  const expiredEl = document.getElementById('statExpired');
  const expiringEl = document.getElementById('statExpiring');
  const okEl = document.getElementById('statOk');
  
  if (expiredEl) expiredEl.textContent = expired;
  if (expiringEl) expiringEl.textContent = expiring;
  if (okEl) okEl.textContent = ok;
}

async function updateMasterCount() {
  const products = await DB.getAllMasterProducts();
  const countEl = document.getElementById('masterCount');
  if (countEl) countEl.textContent = products.length;
}

async function editItem(id) {
  // TODO: Implement edit modal with AMS number, serial number, etc.
  showToast('Edit functionality coming soon', 'info');
}

async function deleteItem(id) {
  if (!confirm('Delete this item?')) return;
  
  await DB.deleteInventoryItem(id);
  await refreshAll();
  showToast('Item deleted', 'success');
}

function openBulkModal() {
  const modal = document.getElementById('bulkModal');
  if (modal) {
    modal.classList.add('show');
    document.getElementById('bulkInput').value = '';
    document.getElementById('bulkProgress').classList.remove('show');
    document.getElementById('bulkResults').innerHTML = '';
  }
}

function closeBulkModal() {
  const modal = document.getElementById('bulkModal');
  if (modal) modal.classList.remove('show');
}

// ========================================
// MASTER DATA IMPORT (From Ammoos)
// ========================================
async function importMasterData(file, mode = 'replace') {
  const text = await file.text();
  const lines = text.split(/\r?\n/);
  
  if (lines.length === 0) {
    showToast('Empty file', 'error');
    return;
  }
  
  // Parse CSV header
  const header = lines[0].toLowerCase().split(',').map(h => h.trim());
  
  const products = [];
  
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    
    const values = line.split(',');
    
    const product = {
      gtin: '',
      name: '',
      rms_code: '',
      company_barcode: '',
      manufacturer: '',
      supplier: '',
      category: '',
      mrp: 0,
      purchase_price: 0
    };
    
    // Map columns
    header.forEach((col, idx) => {
      const val = values[idx] || '';
      
      if (col.includes('gtin') || col.includes('barcode')) product.gtin = val;
      else if (col.includes('name') || col.includes('product')) product.name = val;
      else if (col.includes('rms')) product.rms_code = val;
      else if (col.includes('company')) product.company_barcode = val;
      else if (col.includes('manufacturer') || col.includes('mfr')) product.manufacturer = val;
      else if (col.includes('supplier')) product.supplier = val;
      else if (col.includes('category')) product.category = val;
      else if (col.includes('mrp')) product.mrp = parseFloat(val) || 0;
      else if (col.includes('price')) product.purchase_price = parseFloat(val) || 0;
    });
    
    if (product.gtin || product.rms_code) {
      products.push(product);
    }
  }
  
  if (mode === 'replace') {
    await DB.clearMasterProducts();
  }
  
  for (const product of products) {
    await DB.addMasterProduct(product);
  }
  
  await buildAllIndexes();
  
  showToast(`Imported ${products.length} products (${mode})`, 'success');
  await updateMasterCount();
}

// ========================================
// INITIALIZATION
// ========================================
async function init() {
  // Hide splash screen after 2 seconds
  setTimeout(() => {
    document.getElementById('splashScreen').classList.add('hide');
    document.getElementById('app').classList.add('show');
  }, 2000);
  
  // Initialize database
  try {
    await DB.init();
    console.log('Database initialized');
    
    // Build all indexes
    await buildAllIndexes();
    
    // Load UI
    await refreshAll();
    
    // Setup event listeners
    setupEventListeners();
    
    console.log('App initialized');
  } catch (error) {
    console.error('Initialization error:', error);
    showToast('Failed to initialize app', 'error');
  }
}

function setupEventListeners() {
  // Barcode input
  const barcodeInput = document.getElementById('barcodeInput');
  if (barcodeInput) {
    barcodeInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        processBarcode(barcodeInput.value);
      }
    });
    
    barcodeInput.addEventListener('paste', async (e) => {
      e.preventDefault();
      const text = e.clipboardData.getData('text');
      await processBarcode(text);
    });
  }
  
  // TODO: Add more event listeners for scanner, bulk paste, etc.
}

// Start the app
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

console.log('✅ Expiry Tracker v6.0.0 - AMMOOS READY loaded');
