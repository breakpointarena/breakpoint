import { FOOD_CATEGORIES, LEGACY_FOOD_CATEGORIES } from "@/lib/expenses/categories";

export type FoodCategory = (typeof FOOD_CATEGORIES)[number] | (typeof LEGACY_FOOD_CATEGORIES)[number];
export type FoodStatus = "available" | "out_of_stock" | "hidden";

export interface MenuItem {
  id: string;
  name: string;
  category: FoodCategory;
  subcategory?: string | null;
  price: number;
  is_mrp_item?: boolean;
  quantity: number;
  status: FoodStatus;
  description: string | null;
  image_url: string | null;
  created_at?: string;
  updated_at?: string;
}
