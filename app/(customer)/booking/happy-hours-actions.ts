"use server";

import { supabaseAdmin } from "@/lib/supabase/server";
import { HappyHourRule } from "@/lib/happy-hours";
import { CACHE_TAGS, createCachedQuery } from "@/lib/cache/tags";
import { getArenaSettings } from "@/lib/settings/server";

const fetchCachedActiveHappyHours = createCachedQuery(
  async () => {
    const { data, error } = await supabaseAdmin
      .from("happy_hour_rules")
      .select("*")
      .eq("status", "LIVE")
      .order("discount", { ascending: false });

    if (error) throw error;
    return data || [];
  },
  ["active-happy-hours"],
  { tags: [CACHE_TAGS.happyHours], revalidate: 300 }
);

const fetchCachedHappyHourById = createCachedQuery(
  async (id: string) => {
    const { data, error } = await supabaseAdmin
      .from("happy_hour_rules")
      .select("*")
      .eq("id", id)
      .single();

    if (error) throw error;
    return data;
  },
  ["happy-hour-by-id"],
  { tags: [CACHE_TAGS.happyHours], revalidate: 300 }
);

/**
 * Get all LIVE happy hour rules
 */
export async function getActiveHappyHours(): Promise<{ success: boolean; rules: HappyHourRule[]; error?: string }> {
  try {
    const settings = await getArenaSettings();
    if (!settings.happyHoursEnabled) {
      return { success: true, rules: [] };
    }
    const rules = await fetchCachedActiveHappyHours();
    return {
      success: true,
      rules,
    };
  } catch (err: any) {
    console.error("Error fetching happy hours:", err);
    // Return success with empty rules so booking flow continues
    return {
      success: true,
      rules: []
    };
  }
}

/**
 * Get happy hour rule by ID
 */
export async function getHappyHourById(id: string): Promise<{ success: boolean; rule: HappyHourRule | null; error?: string }> {
  try {
    const rule = await fetchCachedHappyHourById(id);
    return {
      success: true,
      rule
    };
  } catch (err: any) {
    console.error("Error fetching happy hour:", err);
    return {
      success: false,
      rule: null,
      error: err.message || "Failed to fetch happy hour"
    };
  }
}
