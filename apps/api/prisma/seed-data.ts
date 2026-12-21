/**
 * Static reference + demo data used by prisma/seed.ts.
 * All money values are in INR (rupees). Base units: G (weight), ML (volume), PCS (count).
 */

export const OUTLETS = [
  { key: 'outlet1', name: 'Spice Route Jubilee Hills', code: 'HYD-JUB', address: 'Road No. 36, Jubilee Hills', city: 'Hyderabad', state: 'Telangana', pincode: '500033', phone: '+91 40 2355 1101', email: 'jubileehills@spiceroute.test' },
  { key: 'outlet2', name: 'Spice Route Banjara Hills', code: 'HYD-BAN', address: 'Road No. 12, Banjara Hills', city: 'Hyderabad', state: 'Telangana', pincode: '500034', phone: '+91 40 2355 1102', email: 'banjarahills@spiceroute.test' },
  { key: 'outlet3', name: 'Spice Route Gachibowli', code: 'HYD-GAC', address: 'Financial District Road, Gachibowli', city: 'Hyderabad', state: 'Telangana', pincode: '500032', phone: '+91 40 2355 1103', email: 'gachibowli@spiceroute.test' },
] as const;

export const DEFAULT_OUTLET_SETTINGS = {
  consumptionTrigger: 'READY',
  discountLimitPercent: 25,
  delayedOrderMinutes: 20,
  stockAdjustmentApprovalThreshold: 5000,
  enableQrOrdering: true,
  enableQrPayment: false,
  qrPayBeforeSubmit: false,
  lowStockAlerts: true,
  receiptFooter: 'Thank you for dining with Spice Route! Please share your feedback with our team.',
  qrPaymentNote: 'Please pay at the counter or ask your server for assistance.',
};

export const DEFAULT_TAX_CONFIG = {
  pricesIncludeTax: false,
  defaultTaxRate: 5,
  roundOff: true,
};

export const DEPARTMENTS = [
  { key: 'mgmt', name: 'Management', description: 'Outlet and organization leadership' },
  { key: 'kitchen', name: 'Kitchen', description: 'Culinary production and kitchen operations' },
  { key: 'service', name: 'Service', description: 'Front-of-house service, cashiering and floor operations' },
  { key: 'stores', name: 'Stores & Purchase', description: 'Inventory stores and procurement' },
  { key: 'finance', name: 'Finance & Accounts', description: 'Accounts, payments and compliance records' },
  { key: 'hr', name: 'Human Resources', description: 'People operations and scheduling' },
  { key: 'quality', name: 'Quality & Hygiene', description: 'Food safety, hygiene audits and checklists' },
];

export const UOMS = [
  { code: 'G', name: 'Gram', kind: 'WEIGHT', factorToBase: 1 },
  { code: 'KG', name: 'Kilogram', kind: 'WEIGHT', factorToBase: 1000 },
  { code: 'ML', name: 'Millilitre', kind: 'VOLUME', factorToBase: 1 },
  { code: 'L', name: 'Litre', kind: 'VOLUME', factorToBase: 1000 },
  { code: 'PCS', name: 'Piece', kind: 'COUNT', factorToBase: 1 },
  { code: 'DOZEN', name: 'Dozen', kind: 'COUNT', factorToBase: 12 },
] as const;

export const INVENTORY_CATEGORIES = ['Vegetables', 'Dairy', 'Meat & Poultry', 'Seafood', 'Staples & Grains', 'Spices & Condiments', 'Beverages', 'Packaging'] as const;

export const SUPPLIERS = [
  { key: 'sup1', name: 'FreshFarm Produce', contactPerson: 'Ramesh Yadav', phone: '+91 98490 11001', email: 'orders@freshfarm.test', address: 'Bowenpally Market, Secunderabad', gstin: '36AAACF1234F1Z5', paymentTermsDays: 15 },
  { key: 'sup2', name: 'Nandini Dairy Supplies', contactPerson: 'Lakshmi Devi', phone: '+91 98490 11002', email: 'sales@nandinidairy.test', address: 'Kukatpally Industrial Area, Hyderabad', gstin: '36AAACN2345G1Z6', paymentTermsDays: 15 },
  { key: 'sup3', name: 'Deccan Meats & Poultry', contactPerson: 'Mohd. Faheem', phone: '+91 98490 11003', email: 'supply@deccanmeats.test', address: 'Santosh Nagar, Hyderabad', gstin: '36AAACD3456H1Z7', paymentTermsDays: 7 },
  { key: 'sup4', name: 'Bay Seafoods', contactPerson: 'Srinivas Rao', phone: '+91 98490 11004', email: 'catch@bayseafoods.test', address: 'Begumpet Cold Storage, Hyderabad', gstin: '36AAACB4567J1Z8', paymentTermsDays: 7 },
  { key: 'sup5', name: 'Metro Foods & Beverages', contactPerson: 'Kavitha Reddy', phone: '+91 98490 11005', email: 'metro@metrofoods.test', address: 'Cherlapally Industrial Park, Hyderabad', gstin: '36AAACM5678K1Z9', paymentTermsDays: 30 },
] as const;

export interface SeedItem {
  key: string; sku: string; name: string; category: string; base: 'G' | 'ML' | 'PCS'; purchase: 'KG' | 'L' | 'DOZEN';
  reorderLevel: number; reorderQty: number; cost: number; supplier: string; storage: string; opening: number;
}

export const INVENTORY_ITEMS: SeedItem[] = [
  { key: 'tomato', sku: 'VEG-001', name: 'Tomato', category: 'Vegetables', base: 'G', purchase: 'KG', reorderLevel: 5000, reorderQty: 15000, cost: 0.045, supplier: 'sup1', storage: 'CHILLED', opening: 25000 },
  { key: 'onion', sku: 'VEG-002', name: 'Onion', category: 'Vegetables', base: 'G', purchase: 'KG', reorderLevel: 8000, reorderQty: 20000, cost: 0.035, supplier: 'sup1', storage: 'AMBIENT', opening: 30000 },
  { key: 'potato', sku: 'VEG-003', name: 'Potato', category: 'Vegetables', base: 'G', purchase: 'KG', reorderLevel: 8000, reorderQty: 15000, cost: 0.032, supplier: 'sup1', storage: 'AMBIENT', opening: 18000 },
  { key: 'paneer', sku: 'DAI-001', name: 'Paneer', category: 'Dairy', base: 'G', purchase: 'KG', reorderLevel: 2000, reorderQty: 5000, cost: 0.42, supplier: 'sup2', storage: 'CHILLED', opening: 1200 },
  { key: 'butter', sku: 'DAI-002', name: 'Butter', category: 'Dairy', base: 'G', purchase: 'KG', reorderLevel: 1500, reorderQty: 4000, cost: 0.56, supplier: 'sup2', storage: 'CHILLED', opening: 6000 },
  { key: 'cream', sku: 'DAI-003', name: 'Fresh Cream', category: 'Dairy', base: 'ML', purchase: 'L', reorderLevel: 1500, reorderQty: 4000, cost: 0.28, supplier: 'sup2', storage: 'CHILLED', opening: 8000 },
  { key: 'milk', sku: 'DAI-004', name: 'Milk', category: 'Dairy', base: 'ML', purchase: 'L', reorderLevel: 5000, reorderQty: 10000, cost: 0.068, supplier: 'sup2', storage: 'CHILLED', opening: 18000 },
  { key: 'chicken', sku: 'MEA-001', name: 'Chicken (Boneless)', category: 'Meat & Poultry', base: 'G', purchase: 'KG', reorderLevel: 5000, reorderQty: 15000, cost: 0.26, supplier: 'sup3', storage: 'CHILLED', opening: 16000 },
  { key: 'mutton', sku: 'MEA-002', name: 'Mutton (Curry Cut)', category: 'Meat & Poultry', base: 'G', purchase: 'KG', reorderLevel: 3000, reorderQty: 8000, cost: 0.78, supplier: 'sup3', storage: 'CHILLED', opening: 7000 },
  { key: 'fish', sku: 'SEA-001', name: 'Fish Fillet (Basa)', category: 'Seafood', base: 'G', purchase: 'KG', reorderLevel: 2000, reorderQty: 5000, cost: 0.45, supplier: 'sup4', storage: 'FROZEN', opening: 5000 },
  { key: 'prawns', sku: 'SEA-002', name: 'Prawns (Medium)', category: 'Seafood', base: 'G', purchase: 'KG', reorderLevel: 1500, reorderQty: 4000, cost: 0.62, supplier: 'sup4', storage: 'FROZEN', opening: 3000 },
  { key: 'rice', sku: 'STA-001', name: 'Basmati Rice', category: 'Staples & Grains', base: 'G', purchase: 'KG', reorderLevel: 5000, reorderQty: 15000, cost: 0.092, supplier: 'sup5', storage: 'AMBIENT', opening: 30000 },
  { key: 'atta', sku: 'STA-002', name: 'Wheat Atta', category: 'Staples & Grains', base: 'G', purchase: 'KG', reorderLevel: 5000, reorderQty: 10000, cost: 0.048, supplier: 'sup5', storage: 'AMBIENT', opening: 16000 },
  { key: 'oil', sku: 'STA-003', name: 'Sunflower Oil', category: 'Staples & Grains', base: 'ML', purchase: 'L', reorderLevel: 4000, reorderQty: 10000, cost: 0.145, supplier: 'sup5', storage: 'AMBIENT', opening: 14000 },
  { key: 'sugar', sku: 'STA-004', name: 'Sugar', category: 'Staples & Grains', base: 'G', purchase: 'KG', reorderLevel: 4000, reorderQty: 8000, cost: 0.052, supplier: 'sup5', storage: 'AMBIENT', opening: 9000 },
  { key: 'flour', sku: 'STA-005', name: 'Refined Flour (Maida)', category: 'Staples & Grains', base: 'G', purchase: 'KG', reorderLevel: 4000, reorderQty: 8000, cost: 0.046, supplier: 'sup5', storage: 'AMBIENT', opening: 12000 },
  { key: 'garam', sku: 'SPC-001', name: 'Garam Masala', category: 'Spices & Condiments', base: 'G', purchase: 'KG', reorderLevel: 500, reorderQty: 1000, cost: 0.65, supplier: 'sup5', storage: 'AMBIENT', opening: 1600 },
  { key: 'chilli', sku: 'SPC-002', name: 'Red Chilli Powder', category: 'Spices & Condiments', base: 'G', purchase: 'KG', reorderLevel: 600, reorderQty: 1200, cost: 0.46, supplier: 'sup5', storage: 'AMBIENT', opening: 1800 },
  { key: 'turmeric', sku: 'SPC-003', name: 'Turmeric Powder', category: 'Spices & Condiments', base: 'G', purchase: 'KG', reorderLevel: 500, reorderQty: 1000, cost: 0.32, supplier: 'sup5', storage: 'AMBIENT', opening: 1400 },
  { key: 'cumin', sku: 'SPC-004', name: 'Cumin Seeds', category: 'Spices & Condiments', base: 'G', purchase: 'KG', reorderLevel: 400, reorderQty: 800, cost: 0.44, supplier: 'sup5', storage: 'AMBIENT', opening: 1200 },
  { key: 'coffee', sku: 'BEV-001', name: 'Coffee Beans', category: 'Beverages', base: 'G', purchase: 'KG', reorderLevel: 500, reorderQty: 1000, cost: 1.1, supplier: 'sup5', storage: 'AMBIENT', opening: 300 },
  { key: 'tea', sku: 'BEV-002', name: 'Tea Leaves', category: 'Beverages', base: 'G', purchase: 'KG', reorderLevel: 400, reorderQty: 800, cost: 0.62, supplier: 'sup5', storage: 'AMBIENT', opening: 1400 },
  { key: 'cola', sku: 'BEV-003', name: 'Cola Syrup', category: 'Beverages', base: 'ML', purchase: 'L', reorderLevel: 3000, reorderQty: 8000, cost: 0.12, supplier: 'sup5', storage: 'AMBIENT', opening: 10000 },
  { key: 'box', sku: 'PKG-001', name: 'Takeaway Box', category: 'Packaging', base: 'PCS', purchase: 'DOZEN', reorderLevel: 200, reorderQty: 600, cost: 4.5, supplier: 'sup5', storage: 'AMBIENT', opening: 600 },
  { key: 'cup', sku: 'PKG-002', name: 'Paper Cup', category: 'Packaging', base: 'PCS', purchase: 'DOZEN', reorderLevel: 300, reorderQty: 600, cost: 2.2, supplier: 'sup5', storage: 'AMBIENT', opening: 800 },
];

export const MENU_CATEGORIES = [
  { key: 'starters', name: 'Starters', description: 'Tandoori and Indo-Chinese appetisers', sortOrder: 1 },
  { key: 'mains', name: 'Main Course', description: 'Curries and signature mains', sortOrder: 2 },
  { key: 'biryani', name: 'Biryani & Rice', description: 'Dum biryanis and rice preparations', sortOrder: 3 },
  { key: 'chinese', name: 'Chinese', description: 'Wok-tossed noodles and rice', sortOrder: 4 },
  { key: 'breads', name: 'Breads & Tandoor', description: 'Clay-oven breads', sortOrder: 5 },
  { key: 'desserts', name: 'Desserts', description: 'Indian sweets', sortOrder: 6 },
  { key: 'bevs', name: 'Beverages', description: 'Hot and cold beverages', sortOrder: 7 },
] as const;

export interface SeedModifierGroup {
  key: string; name: string; minSelect: number; maxSelect: number; isRequired: boolean; sortOrder: number;
  options: { name: string; priceDelta: number }[];
}

export const MODIFIER_GROUPS: SeedModifierGroup[] = [
  { key: 'spice', name: 'Spice Level', minSelect: 1, maxSelect: 1, isRequired: true, sortOrder: 1, options: [{ name: 'Mild', priceDelta: 0 }, { name: 'Medium', priceDelta: 0 }, { name: 'Spicy', priceDelta: 0 }, { name: 'Extra Spicy', priceDelta: 0 }] },
  { key: 'biryani-addons', name: 'Biryani Add-ons', minSelect: 0, maxSelect: 3, isRequired: false, sortOrder: 2, options: [{ name: 'Raita', priceDelta: 40 }, { name: 'Mirchi ka Salan', priceDelta: 50 }, { name: 'Extra Gravy', priceDelta: 60 }] },
  { key: 'bev-size', name: 'Beverage Size', minSelect: 1, maxSelect: 1, isRequired: true, sortOrder: 3, options: [{ name: 'Regular', priceDelta: 0 }, { name: 'Large', priceDelta: 40 }] },
  { key: 'bread-extras', name: 'Bread Extras', minSelect: 0, maxSelect: 2, isRequired: false, sortOrder: 4, options: [{ name: 'Extra Butter', priceDelta: 15 }, { name: 'Cheese', priceDelta: 30 }] },
];

export interface SeedMenuItem {
  key: string; category: string; name: string; price: number; taxRate: number; veg: boolean; prepMinutes: number; description: string;
  modifiers?: string[];
}

export const MENU_ITEMS: SeedMenuItem[] = [
  { key: 'paneer-tikka', category: 'starters', name: 'Paneer Tikka', price: 320, taxRate: 5, veg: true, prepMinutes: 15, description: 'Char-grilled cottage cheese with peppers and mint chutney', modifiers: ['spice'] },
  { key: 'chicken-tikka', category: 'starters', name: 'Chicken Tikka', price: 380, taxRate: 5, veg: false, prepMinutes: 18, description: 'Yoghurt-marinated chicken skewers from the tandoor', modifiers: ['spice'] },
  { key: 'chilli-chicken', category: 'starters', name: 'Chilli Chicken', price: 340, taxRate: 5, veg: false, prepMinutes: 15, description: 'Crispy chicken tossed with peppers and spring onion', modifiers: ['spice'] },
  { key: 'veg-manchurian', category: 'starters', name: 'Veg Manchurian', price: 240, taxRate: 5, veg: true, prepMinutes: 12, description: 'Vegetable dumplings in a tangy Indo-Chinese sauce' },
  { key: 'apollo-fish', category: 'starters', name: 'Apollo Fish', price: 420, taxRate: 5, veg: false, prepMinutes: 15, description: 'Hyderabadi-style crispy fish with curry leaves and chillies', modifiers: ['spice'] },
  { key: 'paneer-butter-masala', category: 'mains', name: 'Paneer Butter Masala', price: 320, taxRate: 5, veg: true, prepMinutes: 15, description: 'Cottage cheese simmered in a creamy tomato-butter gravy', modifiers: ['spice'] },
  { key: 'butter-chicken', category: 'mains', name: 'Butter Chicken', price: 420, taxRate: 5, veg: false, prepMinutes: 18, description: 'Tandoori chicken in a silky makhani gravy', modifiers: ['spice'] },
  { key: 'dal-makhani', category: 'mains', name: 'Dal Makhani', price: 280, taxRate: 5, veg: true, prepMinutes: 15, description: 'Slow-cooked black lentils finished with butter and cream', modifiers: ['spice'] },
  { key: 'palak-paneer', category: 'mains', name: 'Palak Paneer', price: 300, taxRate: 5, veg: true, prepMinutes: 15, description: 'Paneer cubes in a spiced spinach gravy', modifiers: ['spice'] },
  { key: 'kadai-mushroom', category: 'mains', name: 'Kadai Mushroom', price: 300, taxRate: 5, veg: true, prepMinutes: 15, description: 'Mushrooms tossed with bell peppers and freshly pounded kadai masala', modifiers: ['spice'] },
  { key: 'chicken-biryani', category: 'biryani', name: 'Hyderabadi Chicken Biryani', price: 360, taxRate: 5, veg: false, prepMinutes: 20, description: 'Dum-cooked long-grain rice layered with spiced chicken', modifiers: ['spice', 'biryani-addons'] },
  { key: 'mutton-biryani', category: 'biryani', name: 'Mutton Biryani', price: 460, taxRate: 5, veg: false, prepMinutes: 22, description: 'Signature kachchi-style mutton biryani with saffron', modifiers: ['spice', 'biryani-addons'] },
  { key: 'veg-biryani', category: 'biryani', name: 'Veg Dum Biryani', price: 280, taxRate: 5, veg: true, prepMinutes: 18, description: 'Fragrant rice with garden vegetables and fried onions', modifiers: ['spice', 'biryani-addons'] },
  { key: 'jeera-rice', category: 'biryani', name: 'Jeera Rice', price: 180, taxRate: 5, veg: true, prepMinutes: 10, description: 'Steamed basmati rice tempered with cumin' },
  { key: 'hakka-noodles', category: 'chinese', name: 'Veg Hakka Noodles', price: 240, taxRate: 5, veg: true, prepMinutes: 12, description: 'Wok-tossed noodles with julienned vegetables' },
  { key: 'chicken-fried-rice', category: 'chinese', name: 'Chicken Fried Rice', price: 300, taxRate: 5, veg: false, prepMinutes: 12, description: 'Classic wok-fried rice with chicken and spring onion' },
  { key: 'chilli-paneer', category: 'chinese', name: 'Chilli Paneer', price: 300, taxRate: 5, veg: true, prepMinutes: 12, description: 'Crispy paneer tossed in a spicy chilli sauce', modifiers: ['spice'] },
  { key: 'butter-naan', category: 'breads', name: 'Butter Naan', price: 60, taxRate: 5, veg: true, prepMinutes: 6, description: 'Soft tandoori naan brushed with butter', modifiers: ['bread-extras'] },
  { key: 'garlic-naan', category: 'breads', name: 'Garlic Naan', price: 75, taxRate: 5, veg: true, prepMinutes: 6, description: 'Naan topped with garlic and coriander', modifiers: ['bread-extras'] },
  { key: 'tandoori-roti', category: 'breads', name: 'Tandoori Roti', price: 35, taxRate: 5, veg: true, prepMinutes: 5, description: 'Whole-wheat flatbread from the clay oven' },
  { key: 'gulab-jamun', category: 'desserts', name: 'Gulab Jamun', price: 140, taxRate: 5, veg: true, prepMinutes: 5, description: 'Warm milk dumplings soaked in cardamom syrup (2 pcs)' },
  { key: 'double-ka-meetha', category: 'desserts', name: 'Double ka Meetha', price: 160, taxRate: 5, veg: true, prepMinutes: 5, description: 'Hyderabadi bread pudding with saffron and nuts' },
  { key: 'masala-chai', category: 'bevs', name: 'Masala Chai', price: 60, taxRate: 12, veg: true, prepMinutes: 5, description: 'Spiced Indian milk tea', modifiers: ['bev-size'] },
  { key: 'filter-coffee', category: 'bevs', name: 'Filter Coffee', price: 80, taxRate: 12, veg: true, prepMinutes: 5, description: 'South Indian filter coffee with frothy milk', modifiers: ['bev-size'] },
  { key: 'lime-soda', category: 'bevs', name: 'Fresh Lime Soda', price: 110, taxRate: 12, veg: true, prepMinutes: 4, description: 'Sweet or salted sparkling lime soda', modifiers: ['bev-size'] },
  { key: 'mango-lassi', category: 'bevs', name: 'Mango Lassi', price: 140, taxRate: 12, veg: true, prepMinutes: 5, description: 'Chilled yoghurt smoothie with alphonso mango', modifiers: ['bev-size'] },
  { key: 'cola', category: 'bevs', name: 'Cola (300 ml)', price: 90, taxRate: 12, veg: true, prepMinutes: 2, description: 'Chilled cola served over ice', modifiers: ['bev-size'] },
];

export const STATIONS = [
  { code: 'MAIN', name: 'Main Kitchen', description: 'Curries, biryanis, rice and desserts', sortOrder: 1 },
  { code: 'TANDOOR', name: 'Tandoor', description: 'Tikkas and clay-oven breads', sortOrder: 2 },
  { code: 'CHINESE', name: 'Chinese Wok', description: 'Indo-Chinese starters, noodles and fried rice', sortOrder: 3 },
  { code: 'BEVERAGE', name: 'Beverages', description: 'Hot and cold beverages', sortOrder: 4 },
] as const;

/** menuItemKey -> station codes */
export const STATION_ROUTES: Record<string, string[]> = {
  'paneer-tikka': ['TANDOOR'], 'chicken-tikka': ['TANDOOR'], 'chilli-chicken': ['CHINESE'], 'veg-manchurian': ['CHINESE'], 'apollo-fish': ['CHINESE'],
  'paneer-butter-masala': ['MAIN'], 'butter-chicken': ['MAIN'], 'dal-makhani': ['MAIN'], 'palak-paneer': ['MAIN'], 'kadai-mushroom': ['MAIN'],
  'chicken-biryani': ['MAIN'], 'mutton-biryani': ['MAIN'], 'veg-biryani': ['MAIN'], 'jeera-rice': ['MAIN'],
  'hakka-noodles': ['CHINESE'], 'chicken-fried-rice': ['CHINESE'], 'chilli-paneer': ['CHINESE'],
  'butter-naan': ['TANDOOR'], 'garlic-naan': ['TANDOOR'], 'tandoori-roti': ['TANDOOR'],
  'gulab-jamun': ['MAIN'], 'double-ka-meetha': ['MAIN'],
  'masala-chai': ['BEVERAGE'], 'filter-coffee': ['BEVERAGE'], 'lime-soda': ['BEVERAGE'], 'mango-lassi': ['BEVERAGE'], 'cola': ['BEVERAGE'],
};

/** menuItemKey -> recipe ingredients as [inventoryItemKey, quantityBaseUnits] per serving */
export const RECIPES: Record<string, [string, number][]> = {
  'paneer-tikka': [['paneer', 180], ['cream', 30], ['tomato', 40], ['onion', 40], ['garam', 3], ['chilli', 5]],
  'chicken-tikka': [['chicken', 200], ['cream', 30], ['onion', 30], ['garam', 3], ['chilli', 5]],
  'paneer-butter-masala': [['paneer', 160], ['butter', 25], ['cream', 40], ['tomato', 150], ['onion', 60], ['garam', 3], ['chilli', 5]],
  'butter-chicken': [['chicken', 200], ['butter', 30], ['cream', 50], ['tomato', 160], ['onion', 60], ['garam', 3], ['chilli', 5]],
  'dal-makhani': [['butter', 25], ['cream', 40], ['tomato', 120], ['onion', 60], ['milk', 60], ['garam', 3], ['chilli', 4]],
  'chicken-biryani': [['chicken', 220], ['rice', 180], ['onion', 80], ['butter', 25], ['garam', 3], ['chilli', 4]],
  'mutton-biryani': [['mutton', 220], ['rice', 180], ['onion', 80], ['butter', 25], ['garam', 3], ['chilli', 4]],
  'veg-biryani': [['rice', 180], ['onion', 70], ['butter', 20], ['tomato', 60], ['garam', 3], ['chilli', 4]],
  'hakka-noodles': [['flour', 150], ['onion', 40], ['tomato', 40], ['oil', 15], ['chilli', 4]],
  'chicken-fried-rice': [['rice', 180], ['chicken', 80], ['onion', 40], ['oil', 15], ['chilli', 3]],
  'butter-naan': [['flour', 90], ['milk', 25], ['butter', 12], ['sugar', 4]],
  'garlic-naan': [['flour', 90], ['milk', 25], ['butter', 15], ['sugar', 4]],
  'gulab-jamun': [['milk', 100], ['sugar', 40], ['flour', 20], ['butter', 10]],
  'masala-chai': [['milk', 120], ['tea', 6], ['sugar', 10]],
  'filter-coffee': [['milk', 120], ['coffee', 12], ['sugar', 10]],
  'mango-lassi': [['milk', 150], ['sugar', 20]],
  'cola': [['cola', 60]],
};

export const TABLE_LAYOUT: Record<string, { name: string; section: string; seats: number }[]> = {
  outlet1: [
    { name: 'G-01', section: 'Ground Floor', seats: 4 }, { name: 'G-02', section: 'Ground Floor', seats: 4 }, { name: 'G-03', section: 'Ground Floor', seats: 4 }, { name: 'G-04', section: 'Ground Floor', seats: 6 },
    { name: 'T-01', section: 'Terrace', seats: 4 }, { name: 'T-02', section: 'Terrace', seats: 4 }, { name: 'T-03', section: 'Terrace', seats: 4 }, { name: 'T-04', section: 'Terrace', seats: 6 },
    { name: 'P-01', section: 'Private Dining', seats: 8 }, { name: 'P-02', section: 'Private Dining', seats: 8 }, { name: 'P-03', section: 'Private Dining', seats: 10 }, { name: 'P-04', section: 'Private Dining', seats: 12 },
  ],
  outlet2: [
    { name: 'G-01', section: 'Ground Floor', seats: 4 }, { name: 'G-02', section: 'Ground Floor', seats: 4 }, { name: 'G-03', section: 'Ground Floor', seats: 4 }, { name: 'G-04', section: 'Ground Floor', seats: 6 },
    { name: 'T-01', section: 'Terrace', seats: 4 }, { name: 'T-02', section: 'Terrace', seats: 4 }, { name: 'T-03', section: 'Terrace', seats: 4 }, { name: 'T-04', section: 'Terrace', seats: 6 },
  ],
  outlet3: [
    { name: 'G-01', section: 'Ground Floor', seats: 4 }, { name: 'G-02', section: 'Ground Floor', seats: 4 }, { name: 'G-03', section: 'Ground Floor', seats: 4 }, { name: 'G-04', section: 'Ground Floor', seats: 6 },
    { name: 'T-01', section: 'Terrace', seats: 4 }, { name: 'T-02', section: 'Terrace', seats: 6 },
  ],
};

export const SHIFTS = [
  { name: 'Morning', startTime: '09:00', endTime: '17:00', breakMinutes: 30 },
  { name: 'Evening', startTime: '16:00', endTime: '00:00', breakMinutes: 30 },
];

export const EXPENSE_CATEGORIES = ['Rent', 'Utilities', 'Salaries & Wages', 'Repairs & Maintenance', 'Marketing', 'Kitchen Supplies', 'Licenses & Fees', 'Miscellaneous'];

/** Demo employee records for outlet-scoped demo accounts (keyed by demo account email). */
export const EMPLOYEE_FOR_ACCOUNT: Record<string, { designation: string; department: string; outlet: string; stationCode?: string }> = {
  'outlet.manager@spiceroute.test': { designation: 'Outlet Manager', department: 'mgmt', outlet: 'outlet1' },
  'outlet2.manager@spiceroute.test': { designation: 'Outlet Manager', department: 'mgmt', outlet: 'outlet2' },
  'kitchen.manager@spiceroute.test': { designation: 'Kitchen Manager', department: 'kitchen', outlet: 'outlet1' },
  'chef.main@spiceroute.test': { designation: 'Chef de Partie - Main Kitchen', department: 'kitchen', outlet: 'outlet1', stationCode: 'MAIN' },
  'chef.tandoor@spiceroute.test': { designation: 'Chef de Partie - Tandoor', department: 'kitchen', outlet: 'outlet1', stationCode: 'TANDOOR' },
  'chef.chinese@spiceroute.test': { designation: 'Chef de Partie - Chinese', department: 'kitchen', outlet: 'outlet1', stationCode: 'CHINESE' },
  'chef.beverages@spiceroute.test': { designation: 'Beverage Chef', department: 'kitchen', outlet: 'outlet1', stationCode: 'BEVERAGE' },
  'floor@spiceroute.test': { designation: 'Floor Manager', department: 'service', outlet: 'outlet1' },
  'cashier@spiceroute.test': { designation: 'Cashier', department: 'service', outlet: 'outlet1' },
  'waiter@spiceroute.test': { designation: 'Waiter', department: 'service', outlet: 'outlet1' },
};

export interface SeedChecklistTemplate { key: string; title: string; outlet: string | null; category: string; frequency: string; description: string; items: { label: string; requiresPhoto?: boolean; requiresValue?: boolean; valueUnit?: string }[]; }

export const CHECKLIST_TEMPLATES: SeedChecklistTemplate[] = [
  {
    key: 'opening', title: 'Daily Kitchen Opening Checklist', outlet: 'outlet1', category: 'OPENING', frequency: 'DAILY', description: 'Complete before the kitchen starts service.',
    items: [
      { label: 'All kitchen staff present and in uniform' },
      { label: 'Gas lines and valves checked for leaks' },
      { label: 'Cold storage units at or below 4°C', requiresValue: true, valueUnit: '°C' },
      { label: 'Hand wash stations stocked with soap and sanitiser' },
      { label: 'Preparation counters sanitised' },
    ],
  },
  {
    key: 'closing', title: 'Daily Kitchen Closing Checklist', outlet: 'outlet1', category: 'CLOSING', frequency: 'DAILY', description: 'Complete at the end of dinner service.',
    items: [
      { label: 'All gas burners and ovens switched off' },
      { label: 'Leftover food labelled and stored' },
      { label: 'Waste bins emptied and cleaned' },
      { label: 'Floors mopped and drains flushed' },
      { label: 'Refrigerators closed and locked' },
    ],
  },
  {
    key: 'fridge', title: 'Fridge & Freezer Temperature Log', outlet: 'outlet1', category: 'FRIDGE_TEMP', frequency: 'DAILY', description: 'Record temperatures of all cold storage units twice a day.',
    items: [
      { label: 'Main walk-in chiller', requiresValue: true, valueUnit: '°C' },
      { label: 'Dairy chiller', requiresValue: true, valueUnit: '°C' },
      { label: 'Freezer unit', requiresValue: true, valueUnit: '°C' },
    ],
  },
  {
    key: 'hygiene', title: 'Weekly Hygiene & Sanitation Audit', outlet: null, category: 'CLEANING', frequency: 'WEEKLY', description: 'Organization-wide weekly hygiene walkthrough.',
    items: [
      { label: 'Dining area tables and chairs sanitised' },
      { label: 'Washrooms clean and stocked' },
      { label: 'Kitchen exhaust filters cleaned' },
      { label: 'Pest control traps checked and logged' },
      { label: 'Any hygiene issue photographed', requiresPhoto: true },
    ],
  },
];
