"use server";

import { supabaseAdmin } from "@/lib/supabase/server";
import { getVerifiedCustomerPhone } from "@/lib/auth/customer-session";
import { CACHE_TAGS, createCachedQuery, invalidateCacheTag } from "@/lib/cache/tags";
import { getArenaSettings } from "@/lib/settings/server";

const fetchCachedBookingMenuItems = createCachedQuery(
  async () => {
    const { data, error } = await supabaseAdmin
      .from("menu_items")
      .select("*")
      .eq("status", "available")
      .order("category", { ascending: true })
      .order("name", { ascending: true });

    if (error) throw error;
    return data || [];
  },
  ["customer-booking-menu-items"],
  { tags: [CACHE_TAGS.menuItems], revalidate: 60 }
);

export async function getMenuItems() {
  try {
    const items = await fetchCachedBookingMenuItems();
    return { success: true, items };
  } catch (err: any) {
    console.error("Error fetching menu items:", err);
    return { success: false, error: err.message, items: [] };
  }
}

export async function getBookingOrderedFood(bookingId: string) {
  try {
    if (!bookingId) {
      return { success: false, items: [] as any[] };
    }

    const verifiedPhone = await getVerifiedCustomerPhone();
    if (!verifiedPhone) {
      return { success: false, verificationRequired: true, items: [] as any[] };
    }

    const { data: booking, error } = await supabaseAdmin
      .from("bookings")
      .select(`
        id,
        booking_number,
        food_subtotal,
        booking_food_items(
          id,
          menu_item_id,
          item_name,
          item_category,
          quantity,
          unit_price,
          line_total,
          status,
          created_at
        )
      `)
      .eq("id", bookingId)
      .eq("customer_phone", verifiedPhone)
      .maybeSingle();

    if (error) throw error;
    if (!booking) {
      return { success: false, items: [] as any[] };
    }

    const items = (booking.booking_food_items || [])
      .filter((item: any) => String(item.status || "").toLowerCase() !== "cancelled")
      .sort(
        (a: any, b: any) =>
          new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );

    return {
      success: true,
      bookingNumber: booking.booking_number,
      foodSubtotal: Number(booking.food_subtotal || 0),
      items,
    };
  } catch (err: any) {
    console.error("Error fetching booking ordered food:", err);
    return { success: false, error: err.message, items: [] as any[] };
  }
}

export async function addFoodToBooking(
  bookingId: string,
  foodItems: Array<{
    menu_item_id: string;
    item_name: string;
    item_category: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }>
) {
  try {
    const arenaSettings = await getArenaSettings();
    if (!arenaSettings.foodEnabled) {
      return { success: false, error: "Food ordering is currently disabled." };
    }

    // Get booking details first
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("customer_phone, food_subtotal, device_subtotal, total_amount, subscription_discount, promo_discount, happy_hour_discount, hour_pass_discount")
      .eq("id", bookingId)
      .single();

    if (bookingError) throw bookingError;

    // The booking id comes from the URL, so it identifies a booking but proves
    // nothing about who is asking. Without this, anyone holding (or guessing) an
    // id could load another customer's tab with food they would be billed for.
    const verifiedPhone = await getVerifiedCustomerPhone();

    if (!verifiedPhone || verifiedPhone !== booking.customer_phone) {
      return {
        success: false,
        error: "Please verify your mobile number to add food to this booking.",
        verificationRequired: true,
      };
    }

    // Insert food items
    const foodItemsToInsert = foodItems.map(item => ({
      booking_id: bookingId,
      ...item,
      status: "pending"
    }));

    const { error: insertError } = await supabaseAdmin
      .from("booking_food_items")
      .insert(foodItemsToInsert);

    if (insertError) throw insertError;

    // Calculate new food subtotal
    const newFoodSubtotal = (booking.food_subtotal || 0) + foodItems.reduce((sum, item) => sum + item.line_total, 0);
    const newTotalAmount = Math.max(
      0,
      (booking.device_subtotal || 0) +
        newFoodSubtotal -
        Number(booking.subscription_discount || 0) -
        Number(booking.promo_discount || 0) -
        Number(booking.happy_hour_discount || 0) -
        Number(booking.hour_pass_discount || 0)
    );

    // Update booking totals
    const { error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        food_subtotal: newFoodSubtotal,
        total_amount: newTotalAmount
      })
      .eq("id", bookingId);

    if (updateError) throw updateError;

    invalidateCacheTag(CACHE_TAGS.menuItems);
    return { success: true, phone: booking.customer_phone };
  } catch (err: any) {
    console.error("Error adding food to booking:", err);
    return { success: false, error: err.message };
  }
}
