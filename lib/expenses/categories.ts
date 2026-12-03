export const OPERATING_EXPENSE_GROUPS = {
  Inventory: ["Food Stock", "Beverage Stock", "Packaged Snacks", "Kitchen Supplies"],
  Utilities: ["Rent", "Electricity", "Water", "Internet", "Gas"],
  Employee: ["Salaries", "Wages", "Incentives", "Food"],
  Employer: ["Food"],
  Maintenance: ["Gaming Equipment", "Snooker Tables", "AC Service", "Furniture Repairs", "Cleaning"],
  Marketing: ["Posters", "Digital Ads", "Events", "Printing"],
  Office: ["Stationery", "Software Subscriptions", "POS Supplies"],
  Finance: ["Bank Charges", "Payment Gateway Fees"],
  Compliance: ["Licenses", "GST Filing", "Professional Fees"],
  Miscellaneous: ["Transportation", "Petty Cash", "Other Expenses"],
} as const;

export type OperatingExpenseGroup = keyof typeof OPERATING_EXPENSE_GROUPS;
export const OPERATING_EXPENSE_GROUP_NAMES = Object.keys(OPERATING_EXPENSE_GROUPS) as OperatingExpenseGroup[];

export const CAPITAL_ASSET_CATEGORIES = [
  "Gaming Equipment",
  "Gaming Tables",
  "Electronics",
  "Kitchen Equipment",
  "Furniture & Fixtures",
  "Electrical & Appliances",
  "IT & Networking",
  "Office Equipment",
  "Interior & Renovation",
  "Vehicles",
  "Other Assets",
] as const;

export const CAPITAL_ASSET_EXAMPLES: Record<(typeof CAPITAL_ASSET_CATEGORIES)[number], string[]> = {
  "Gaming Equipment": ["PS5 Consoles", "Xbox Consoles", "Gaming PCs", "VR Headsets", "Gaming Controllers", "Gaming Accessories"],
  "Gaming Tables": ["Snooker Tables", "Pool Tables", "Foosball Tables", "Air Hockey Tables", "Table Tennis Tables"],
  Electronics: ["Smart TVs", "Monitors", "Sound Systems", "Speakers", "Projectors", "Printers"],
  "Kitchen Equipment": ["Coffee Machine", "Refrigerator", "Deep Freezer", "Microwave Oven", "Induction Stove", "Water Purifier", "Mixer / Blender"],
  "Furniture & Fixtures": ["Tables", "Chairs", "Sofas", "Reception Desk", "Shelves", "Storage Racks", "Cabinets"],
  "Electrical & Appliances": ["Air Conditioners", "Ceiling Fans", "Exhaust Fans", "UPS", "Inverter", "Generator"],
  "IT & Networking": ["Wi-Fi Router", "Network Switch", "LAN Cables", "CCTV Cameras", "DVR / NVR", "Biometric Device"],
  "Office Equipment": ["POS Machine", "Barcode Scanner", "Cash Drawer", "Receipt Printer", "Laptop", "Desktop Computer"],
  "Interior & Renovation": ["Painting", "Flooring", "False Ceiling", "Lighting", "Sign Boards", "Glass Works", "Civil Works"],
  Vehicles: ["Delivery Bike", "Company Vehicle"],
  "Other Assets": ["Security Equipment", "Fire Extinguishers", "Decorative Items", "Miscellaneous Assets"],
};

export const FOOD_CATEGORIES = [
  "Beverages",
  "Snacks",
  "Bakery & Packaged Snacks",
  "Momos",
  "Burgers",
  "Sandwiches",
  "Instant Meals",
  "Egg Specials",
] as const;

export const FOOD_SUBCATEGORIES: Record<(typeof FOOD_CATEGORIES)[number], string[]> = {
  Beverages: ["Tea", "Coffee", "Cold Coffee", "Soft Drinks"],
  Snacks: ["French Fries", "Peri Peri Fries", "Samosa", "Chips", "Popcorn"],
  "Bakery & Packaged Snacks": ["Biscuits", "Cookies", "Chocolates", "Cakes", "Muffins"],
  Momos: ["Veg Momos", "Chicken Momos", "Steamed Momos", "Fried Momos"],
  Burgers: ["Chicken Burger", "Veg Burger"],
  Sandwiches: ["Veg Sandwich"],
  "Instant Meals": ["Maggi"],
  "Egg Specials": ["Bread Omelet", "Omelet", "Double Egg Omelet"],
};

export const LEGACY_FOOD_CATEGORIES = ["Drinks", "Meals"] as const;
