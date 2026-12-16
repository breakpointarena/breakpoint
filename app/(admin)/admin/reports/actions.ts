"use server";

import { supabaseAdmin } from "@/lib/supabase/server";
import { requireAdmin, requireAdminOrStaffPermission, requireStaff } from "@/lib/auth/require-admin";
import {
  isBillableBooking,
  outstandingAmount,
  settlementStatus,
} from "@/lib/payments/paymentStatus";
import { foodPaymentRatio, revenueSplit, type BookingMoney } from "@/lib/payments/revenueSplit";
import { partitionCancelled, refundPosition } from "@/lib/reports/cancellations";
import { resolveSlotlessBookingDevice, type DeviceLookupEntry } from "@/lib/reports/deviceFallback";
import { bookingRevenueDate } from "@/lib/reports/revenueWindow";
import { arenaDate } from "@/lib/utils/dates";
import { randomUUID } from "node:crypto";
import { CAPITAL_ASSET_CATEGORIES, OPERATING_EXPENSE_GROUPS } from "@/lib/expenses/categories";
import type { ExpenseSubmissionInput } from "@/lib/expenses/types";
import { getArenaSettingsForRole } from "@/lib/settings/server";

/** The money columns, named as `revenueSplit` wants them. */
function moneyOf(booking: any): BookingMoney {
  return {
    deviceSubtotal: booking.device_subtotal,
    foodSubtotal: booking.food_subtotal,
    accessoriesSubtotal: booking.accessories_subtotal,
    subscriptionDiscount: booking.subscription_discount,
    promoDiscount: booking.promo_discount,
    happyHourDiscount: booking.happy_hour_discount,
    hourPassDiscount: booking.hour_pass_discount,
    amountPaid: Math.max(0, Number(booking.amount_paid || 0) - Number(booking.wallet_amount || 0)),
  };
}

export interface ReportFilters {
  dateFrom?: string;
  dateTo?: string;
}

// Food Reports
export async function getFoodReports(filters?: ReportFilters) {
  await requireAdminOrStaffPermission("reportsEnabled");

  try {
    // Get all bookings with food items - only from PAID bookings or PARTIAL bookings where food is actually paid
    // We need to get the full booking data to calculate how much of the payment went to food
    const { data: allBookings, error } = await supabaseAdmin
      .from("bookings")
      .select(`
        id,
        booking_number,
        customer_name,
        device_subtotal,
        food_subtotal,
        accessories_subtotal,
        subscription_discount,
        promo_discount,
        happy_hour_discount,
        hour_pass_discount,
        total_amount,
        amount_paid,
        wallet_amount,
        status,
        payment_status,
        created_at,
        updated_at,
        payment_groups(paid_at),
        booking_food_items(
          id,
          item_name,
          item_category,
          is_mrp_item,
          quantity,
          unit_price,
          line_total,
          status,
          created_at,
          menu_item:menu_items(is_mrp_item)
        )
      `)
      .neq("status", "cancelled")
      .in("payment_status", ["paid", "partial"])
      .gt("food_subtotal", 0)
      .order("created_at", { ascending: false });

    if (error) throw error;

    // Filter by payment date (use paid_at if available, otherwise use updated_at as fallback)
    let data = allBookings;
    if (filters?.dateFrom || filters?.dateTo) {
      data = (allBookings || []).filter((booking: any) => {
        // Use paid_at from payment_groups, fallback to booking updated_at
        const paidAt = booking.payment_groups?.paid_at || booking.updated_at || booking.created_at;
        if (!paidAt) return false;

        const paidDate = paidAt.split('T')[0];
        if (filters.dateFrom && paidDate < filters.dateFrom) return false;
        if (filters.dateTo && paidDate > filters.dateTo) return false;

        return true;
      });
    }

    // Aggregate by item
    const itemStats: Record<string, {
      itemName: string;
      category: string;
      totalQuantity: number;
      totalRevenue: number;
      orderCount: number;
    }> = {};

    // Aggregate by category
    const categoryStats: Record<string, {
      category: string;
      totalQuantity: number;
      totalRevenue: number;
      itemCount: number;
    }> = {};

    let totalRevenue = 0;
    let mrpRevenue = 0;
    let otherRevenue = 0;
    let totalItemsSold = 0;
    let mrpItemsSold = 0;
    let otherItemsSold = 0;
    const uniqueBookings = new Set<string>();

    (data || []).forEach((booking: any) => {
      const split = revenueSplit(moneyOf(booking));

      // This report is about food that has earned money. An order still to be
      // settled at the desk is not revenue and does not belong here.
      if (split.foodCollected <= 0) {
        return;
      }

      const ratio = foodPaymentRatio(split);

      const soldItems = (booking.booking_food_items || []).filter(
        (item: any) => String(item.status ?? '').toLowerCase() !== 'cancelled'
      );

      // Every line on this order was called off, so there is no sale to report
      // even though the booking itself went ahead.
      if (soldItems.length === 0) return;

      // Track unique booking for totalOrders count
      uniqueBookings.add(booking.booking_number);

      soldItems.forEach((item: any) => {
        const itemName = item.item_name;
        const category = item.item_category || "Uncategorized";
        const isMrpItem = item.is_mrp_item ?? item.menu_item?.is_mrp_item ?? false;

        // What this item has earned so far. A booking is settled as a whole, so
        // a part-paid order is shared across its items rather than pretending
        // one of them was singled out.
        const itemRevenue = Number(item.line_total) * ratio;

        // Item stats
        if (!itemStats[itemName]) {
          itemStats[itemName] = {
            itemName,
            category,
            totalQuantity: 0,
            totalRevenue: 0,
            orderCount: 0
          };
        }
        itemStats[itemName].totalQuantity += item.quantity;
        itemStats[itemName].totalRevenue += itemRevenue;
        itemStats[itemName].orderCount += 1;

        // Category stats
        if (!categoryStats[category]) {
          categoryStats[category] = {
            category,
            totalQuantity: 0,
            totalRevenue: 0,
            itemCount: 0
          };
        }
        categoryStats[category].totalQuantity += item.quantity;
        categoryStats[category].totalRevenue += itemRevenue;
        categoryStats[category].itemCount = Object.values(itemStats).filter(i => i.category === category).length;

        totalRevenue += itemRevenue;
        totalItemsSold += item.quantity;
        if (isMrpItem) {
          mrpRevenue += itemRevenue;
          mrpItemsSold += item.quantity;
        } else {
          otherRevenue += itemRevenue;
          otherItemsSold += item.quantity;
        }
      });
    });

    const topItems = Object.values(itemStats)
      .sort((a, b) => b.totalRevenue - a.totalRevenue)
      .slice(0, 10);

    const categoryBreakdown = Object.values(categoryStats)
      .sort((a, b) => b.totalRevenue - a.totalRevenue);

    // Count unique bookings with paid food
    const totalOrders = uniqueBookings.size;

    return {
      success: true,
      summary: {
        totalRevenue,
        mrpRevenue,
        otherRevenue,
        totalItemsSold,
        mrpItemsSold,
        otherItemsSold,
        totalOrders,
        averageOrderValue: totalOrders ? totalRevenue / totalOrders : 0
      },
      topItems,
      categoryBreakdown,
      recentOrders: (data || []).slice(0, 20).flatMap((b: any) =>
        (b.booking_food_items || []).map((item: any) => ({
          ...item,
          bookings: {
            booking_number: b.booking_number,
            customer_name: b.customer_name,
            status: b.status,
            payment_status: b.payment_status,
            created_at: b.created_at,
            updated_at: b.updated_at,
            payment_groups: b.payment_groups
          }
        }))
      ).slice(0, 20)
    };
  } catch (err: any) {
    console.error("Get food reports error:", err);
    return { success: false, error: err.message };
  }
}

// Device Reports
export async function getDeviceReports(filters?: ReportFilters) {
  await requireAdminOrStaffPermission("reportsEnabled");

  try {
    // Fetch booking amounts and slots so this tab can use the same collected
    // revenue and session-date rules as the Overview tab.
    const [bookingsResult, devicesResult] = await Promise.all([
      supabaseAdmin
        .from("bookings")
        .select(`
        id,
        booking_number,
        customer_name,
        device_subtotal,
        food_subtotal,
        accessories_subtotal,
        subscription_discount,
        promo_discount,
        happy_hour_discount,
        hour_pass_discount,
        amount_paid,
        wallet_amount,
        status,
        payment_status,
        created_at,
        updated_at,
        checked_in_at,
        completed_at,
        walk_in_device_type_name,
        walk_in_preferred_device_id,
        walk_in_player_count,
        payment_groups(paid_at),
        booking_device_slots(
          id,
          device_type,
          device_station_number,
          slot_date,
          slot_start_time,
          slot_end_time,
          duration_hours,
          hourly_rate,
          slot_total,
          player_count,
          extra_players_total,
          created_at
        )
      `)
        .neq("status", "cancelled")
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("devices")
        .select("id, station_number, device_type:device_types(display_name)")
        .order("station_number", { ascending: true }),
    ]);

    if (bookingsResult.error) throw bookingsResult.error;
    if (devicesResult.error) throw devicesResult.error;
    const allData = bookingsResult.data;
    const devices = devicesResult.data || [];

    // Use the same session-date attribution as the Overview revenue card.
    let data = allData || [];
    if (filters?.dateFrom || filters?.dateTo) {
      data = (allData || []).filter((booking: any) => {
        const revenueDate = bookingRevenueDate(booking);
        if (!revenueDate) return false;
        if (filters.dateFrom && revenueDate < filters.dateFrom) return false;
        if (filters.dateTo && revenueDate > filters.dateTo) return false;

        return true;
      });
    }

    /**
     * Food-only orders are not device bookings.
     *
     * A food order carries no `booking_device_slots`, which the aggregation below
     * read as "a device booking whose slot row is missing" and filed under
     * "Unknown" - so this tab listed the counter's food sales as an unnamed
     * device, and counted each one in `totalBookings`, diluting every
     * per-booking average with orders that never used a station. Food Reports
     * already accounts for them.
     *
     * The test is deliberately two-part rather than just "has slots": a booking
     * carrying device revenue but no slot row is a real device booking with
     * missing data, and belongs here under "Unknown" instead of being quietly
     * dropped out of device revenue.
     */
    const deviceBookings = (data || []).filter((booking: any) => {
      // Match Overview's collected-money rule rather than relying on a stored
      // payment_status label, which can lag behind payment edits.
      const collected = Number(booking.amount_paid || 0) - Number(booking.wallet_amount || 0);
      if (collected <= 0) return false;
      const hasSlots = (booking.booking_device_slots || []).length > 0;
      return hasSlots || Number(booking.device_subtotal || 0) > 0;
    });

    // Aggregate by physical device so stations with the same type stay separate.
    type DeviceStat = {
      deviceType: string;
      stationNumber: string | null;
      totalBookings: number;
      totalRevenue: number;
      totalHours: number;
      extraPlayerRevenue: number;
      totalPlayers: number;
      slotCount: number;
    };
    const deviceStats = new Map<string, DeviceStat>();
    const getDeviceStats = (deviceType: string, stationNumber: string | null) => {
      const key = JSON.stringify([deviceType, stationNumber]);
      let stats = deviceStats.get(key);
      if (!stats) {
        stats = {
          deviceType,
          stationNumber,
          totalBookings: 0,
          totalRevenue: 0,
          totalHours: 0,
          extraPlayerRevenue: 0,
          totalPlayers: 0,
          slotCount: 0,
        };
        deviceStats.set(key, stats);
      }
      return stats;
    };

    const devicesById = new Map<string, DeviceLookupEntry>();
    devices.forEach((device: any) => {
      const deviceType = device.device_type?.display_name || "Unknown";
      const stationNumber = String(device.station_number || "").trim() || null;
      if (device.id) {
        devicesById.set(device.id, { deviceType, stationNumber });
      }
      getDeviceStats(deviceType, stationNumber);
    });

    let totalRevenue = 0;
    let totalBookings = 0;
    let totalHours = 0;
    let totalPlayers = 0;

    // Process each booking
    deviceBookings.forEach((booking: any) => {
      const split = revenueSplit(moneyOf(booking));

      // What the slots on this booking have actually earned.
      const bookingDeviceRevenue = split.deviceCollected;
      const deviceSubtotal = Number(booking.device_subtotal || 0);

      // How much of the device charge has been settled, for the parts of a slot
      // that are reported separately from its revenue.
      const collectedFraction =
        split.deviceCharged > 0 ? split.deviceCollected / split.deviceCharged : 0;

      // Get slots for detailed breakdown by physical device.
      const slots = booking.booking_device_slots || [];

      if (slots.length > 0) {
        // Has slots - distribute revenue proportionally
        slots.forEach((slot: any) => {
          const deviceType = slot.device_type || "Unknown";
          const stationNumber = String(slot.device_station_number || "").trim() || null;
          const slotSubtotal = Number(slot.slot_total) + Number(slot.extra_players_total || 0);

          // Proportional revenue for this slot
          const slotProportion = deviceSubtotal > 0 ? slotSubtotal / deviceSubtotal : 0;
          const slotRevenue = bookingDeviceRevenue * slotProportion;
          const stats = getDeviceStats(deviceType, stationNumber);
          stats.totalBookings += 1;
          stats.totalRevenue += slotRevenue;
          stats.totalHours += Number(slot.duration_hours || 0);
          stats.totalPlayers += Number(slot.player_count || 0);
          stats.slotCount += 1;
          /**
           * Earned, not charged.
           *
           * This used to add the whole `extra_players_total` however much of the
           * booking had been paid for, so a column of collected revenue carried
           * one figure of money that was merely owed - and an unpaid booking
           * could show more extra-player revenue than total revenue.
           */
          stats.extraPlayerRevenue +=
            Number(slot.extra_players_total || 0) * collectedFraction;

          totalHours += Number(slot.duration_hours || 0);
          totalPlayers += slot.player_count || 0;
        });
      } else {
        // Missing slot rows - fall back to walk-in metadata before defaulting to "Unknown"
        const fallback = resolveSlotlessBookingDevice(booking, devicesById);
        const stats = getDeviceStats(fallback.deviceType, fallback.stationNumber);
        stats.totalBookings += 1;
        stats.totalRevenue += bookingDeviceRevenue;
        stats.totalHours += fallback.durationHours;
        totalHours += fallback.durationHours;
        if (fallback.playerCount > 0) {
          stats.totalPlayers += fallback.playerCount;
          stats.slotCount += 1;
          totalPlayers += fallback.playerCount;
        }
      }

      totalRevenue += bookingDeviceRevenue;
      totalBookings += 1;
    });

    const deviceBreakdown = Array.from(deviceStats.values())
      .map(({ totalPlayers: players, slotCount, ...device }) => ({
        ...device,
        averagePlayersPerBooking: slotCount > 0 ? players / slotCount : 0,
      }))
      .sort((a, b) =>
        b.totalRevenue - a.totalRevenue ||
        a.deviceType.localeCompare(b.deviceType) ||
        (a.stationNumber || "").localeCompare(b.stationNumber || "")
      );

    // Daily utilization (bookings per day)
    const dailyBookings: Record<string, number> = {};
    deviceBookings.forEach((booking: any) => {
      const slots = booking.booking_device_slots || [];
      if (slots.length > 0) {
        slots.forEach((slot: any) => {
          const date = slot.slot_date;
          dailyBookings[date] = (dailyBookings[date] || 0) + 1;
        });
      } else {
        const date = bookingRevenueDate(booking);
        if (date) dailyBookings[date] = (dailyBookings[date] || 0) + 1;
      }
    });

    return {
      success: true,
      summary: {
        totalRevenue,
        totalBookings,
        totalHours,
        averageRevenuePerBooking: totalBookings ? totalRevenue / totalBookings : 0,
        averagePlayersPerBooking: totalBookings ? totalPlayers / totalBookings : 0
      },
      deviceBreakdown,
      dailyBookings,
      // The table under the breakdown lists what this tab is about, so it is
      // drawn from the same filtered set - a food order has no station or slot to
      // show in it.
      recentBookings: deviceBookings.slice(0, 20)
    };
  } catch (err: any) {
    console.error("Get device reports error:", err);
    return { success: false, error: err.message };
  }
}

// Revenue Reports
export async function getRevenueReports(filters?: ReportFilters) {
  await requireAdminOrStaffPermission("reportsEnabled");

  try {
    let query = supabaseAdmin
      .from("bookings")
      .select(`
        id,
        booking_number,
        customer_name,
        device_subtotal,
        food_subtotal,
        accessories_subtotal,
        subscription_discount,
        promo_discount,
        happy_hour_discount,
        hour_pass_discount,
        manual_discount,
        total_amount,
        amount_paid,
        wallet_amount,
        cash_amount,
        card_amount,
        upi_amount,
        online_amount,
        payment_status,
        booking_source,
        status,
        created_at,
        updated_at,
        checked_in_at,
        booking_device_slots(slot_date, slot_start_time),
        payment_groups(paid_at)
      `)
      // Unpaid bookings are fetched too. They add nothing to revenue - their
      // amount_paid is zero - but the Payment Status panel cannot report what it
      // was never given, and filtering them out here is what made it read "0
      // pending" while money was outstanding.
      //
      // Cancelled ones are fetched for the same reason and separated below. A
      // booking that was paid for and then called off used to be dropped by the
      // database, so the money simply left the report with nothing saying it had
      // gone - and a refund nobody had made looked exactly like one they had.
      ;

    const { data, error } = await query.order("created_at", { ascending: false });

    if (error) throw error;

    const [
      { data: onlineWalletOrders, error: onlineWalletError },
      { data: adminWalletSales, error: adminWalletError },
      { data: eventRegistrationPayments, error: eventRegistrationPaymentsError },
      { data: accessorySales, error: accessorySalesError },
    ] = await Promise.all([
      supabaseAdmin
        .from('payment_orders')
        .select('id, amount, paid_at')
        .eq('purpose', 'wallet_top_up')
        .eq('status', 'fulfilled')
        .not('paid_at', 'is', null),
      supabaseAdmin
        .from('wallet_transactions')
        .select('id, paid_amount, bonus_amount, sale_payment_method, created_at')
        .eq('source', 'admin_wallet_sale')
        .eq('kind', 'top_up')
        .eq('direction', 'credit'),
      supabaseAdmin
        .from('event_registration_payments')
        .select('id, amount, entry_type, payment_method, paid_at'),
      supabaseAdmin
        .from('accessory_sales')
        .select('id, paid_amount, discount_amount, payment_method, cash_amount, upi_amount, card_amount, other_amount, sale_date'),
    ]);
    if (onlineWalletError) throw onlineWalletError;
    if (adminWalletError) throw adminWalletError;
    if (eventRegistrationPaymentsError) throw eventRegistrationPaymentsError;
    if (accessorySalesError) throw accessorySalesError;

    const reportDate = bookingRevenueDate;

    let filteredData = data || [];
    if (filters?.dateFrom || filters?.dateTo) {
      filteredData = (data || []).filter((booking: any) => {
        const date = reportDate(booking);
        if (!date) return false;

        if (filters.dateFrom && date < filters.dateFrom) return false;
        if (filters.dateTo && date > filters.dateTo) return false;

        return true;
      });
    }

    /**
     * Called off, and therefore not trade.
     *
     * Kept out of every revenue figure and every count below - a cancelled
     * booking earns nothing and is owed nothing - but reported on its own, with
     * whatever was collected before it was cancelled. That figure is the arena's
     * refund exposure: money taken for a session nobody played.
     */
    const { active: activeData, cancelled: cancelledData } =
      partitionCancelled(filteredData as any[]);
    const refunds = refundPosition(cancelledData);

    const isInDateRange = (timestamp: string | null | undefined) => {
      if (!timestamp) return false;
      const date = arenaDate(new Date(timestamp));
      if (filters?.dateFrom && date < filters.dateFrom) return false;
      if (filters?.dateTo && date > filters.dateTo) return false;
      return true;
    };
    const walletOnlineSales = (onlineWalletOrders || []).filter((row: any) => isInDateRange(row.paid_at));
    const walletAdminSales = (adminWalletSales || []).filter((row: any) => isInDateRange(row.created_at));
    const eventPayments = (eventRegistrationPayments || []).filter((row: any) => isInDateRange(row.paid_at));
    const accessorySalesInRange = (accessorySales || []).filter((row: any) => {
      const date = String(row.sale_date || '');
      return (!filters?.dateFrom || date >= filters.dateFrom) && (!filters?.dateTo || date <= filters.dateTo);
    });

    /**
     * Money actually received. Every revenue figure is measured over these, so
     * including unpaid bookings above changes no revenue number and no average -
     * it only lets them be counted.
     *
     * Selected on the money rather than on `payment_status`: a booking carrying a
     * payment belongs in the revenue whatever word is stored beside it.
     */
    const revenueBookings = activeData.filter(
      (booking: any) => Number(booking.amount_paid || 0) - Number(booking.wallet_amount || 0) > 0
    );

    /**
     * Bookings that are actually somebody's bill.
     *
     * Two kinds of row are not, and both were being counted as "pending":
     *
     * - An abandoned slot hold. A customer who opens the picker and backs out
     *   leaves a row that `release_slot_hold` moves to `expired` with no
     *   customer and no money. Ten of those sat in a database with three
     *   genuinely unpaid bookings, and the panel read fourteen pending.
     * - A walk-in still on the floor, which is priced at checkout and carries a
     *   total of zero until then. Nothing is owed on it yet.
     */
    const billed = activeData.filter((booking: any) =>
      isBillableBooking({ status: booking.status, total: booking.total_amount })
    );

    /**
     * Counted from the amounts, not from the stored word.
     *
     * `payment_status` is what drifts - a booking that had food added to it after
     * being paid for went on saying `paid` - and it drifts in exactly the
     * direction that empties this panel: the partial count was permanently zero
     * while the arena was owed for the food on it.
     */
    let paidBookingCount = 0;
    let partialBookingCount = 0;
    let pendingBookingCount = 0;

    for (const booking of billed) {
      const settled = settlementStatus({
        amountPaid: booking.amount_paid,
        total: booking.total_amount,
      });

      if (settled === 'paid') paidBookingCount++;
      else if (settled === 'partial') partialBookingCount++;
      else pendingBookingCount++;
    }

    /**
     * What the arena is still owed, across partial and unpaid alike.
     *
     * Measured over the same bookings the panel counts, and from the amounts
     * rather than from `payment_status`: skipping anything stored as `paid` left
     * out the ₹150 of food ordered against an already-paid slot, which is the
     * booking that is precisely being owed for.
     */
    const outstanding = billed.reduce(
      (sum: number, b: any) =>
        sum + outstandingAmount({ amountPaid: b.amount_paid, total: b.total_amount }),
      0
    );

    let totalDiscountsGiven = activeData.reduce((sum: number, booking: any) =>
      sum + Number(booking.subscription_discount || 0)
        + Number(booking.promo_discount || 0)
        + Number(booking.happy_hour_discount || 0)
        + Number(booking.hour_pass_discount || 0)
        + Number(booking.manual_discount || 0), 0);

    let totalRevenue = 0;
    let bookingRevenue = 0;
    let deviceRevenue = 0;
    let foodRevenue = 0;
    let walletRevenue = 0;
    let eventRevenue = 0;
    let accessoryRevenue = 0;
    /** Received beyond anything charged, so it belongs to neither half above. */
    let unallocatedRevenue = 0;

    // Payment method totals
    let totalCash = 0;
    let totalCard = 0;
    let totalUpi = 0;
    let totalOnline = 0;

    // Revenue by source
    const sourceBreakdown: Record<string, {
      source: string;
      totalRevenue: number;
      bookingCount: number;
      transactionCount: number;
    }> = {};

    // Daily revenue
    const dailyRevenue: Record<string, {
      date: string;
      deviceRevenue: number;
      foodRevenue: number;
      walletRevenue: number;
      eventRevenue: number;
      accessoryRevenue: number;
      totalRevenue: number;
    }> = {};

    revenueBookings.forEach((booking: any) => {
      const source = booking.booking_source || "online";

      // Attribute booking revenue to the scheduled session date.
      const revenueDate = reportDate(booking) as string;

      // Calculate actual revenue based on what was actually paid (amount_paid)
      // Revenue = what customer actually paid, not the calculated total_amount
      const revenue = Math.max(0, Number(booking.amount_paid || 0) - Number(booking.wallet_amount || 0));

      /**
       * Device against food, from the amounts rather than from `payment_status`.
       *
       * `deviceRev + foodRev` is what was received, to the paise, so this panel
       * and the payment-method totals beside it cannot drift apart. Anything
       * taken beyond what was ever charged stays out of both halves rather than
       * being quietly attributed to one - see `unallocatedRevenue` below.
       */
      const split = revenueSplit(moneyOf(booking));
      const deviceRev = split.deviceCollected;
      const foodRev = split.foodCollected;
      const bookingAccessoryRev = split.accessoriesCollected;
      const bookingBusinessRev = deviceRev + foodRev;

      unallocatedRevenue += split.overpaid;

      totalRevenue += revenue;
      bookingRevenue += bookingBusinessRev;
      deviceRevenue += deviceRev;
      foodRevenue += foodRev;
      accessoryRevenue += bookingAccessoryRev;

      // Track payment method amounts
      totalCash += Number(booking.cash_amount || 0);
      totalCard += Number(booking.card_amount || 0);
      totalUpi += Number(booking.upi_amount || 0);
      totalOnline += Number(booking.online_amount || 0);

      // Source breakdown
      if (!sourceBreakdown[source]) {
        sourceBreakdown[source] = {
          source,
          totalRevenue: 0,
          bookingCount: 0,
          transactionCount: 0,
        };
      }
      sourceBreakdown[source].totalRevenue += bookingBusinessRev;
      sourceBreakdown[source].bookingCount += 1;
      if (bookingAccessoryRev > 0) {
        const accSource = 'snooker_accessory_sales';
        if (!sourceBreakdown[accSource]) {
          sourceBreakdown[accSource] = {
            source: accSource,
            totalRevenue: 0,
            bookingCount: 0,
            transactionCount: 0,
          };
        }
        sourceBreakdown[accSource].totalRevenue += bookingAccessoryRev;
        sourceBreakdown[accSource].transactionCount += 1;
      }

      // Daily revenue - track booking revenue by session date
      if (!dailyRevenue[revenueDate]) {
        dailyRevenue[revenueDate] = {
          date: revenueDate,
          deviceRevenue: 0,
          foodRevenue: 0,
          walletRevenue: 0,
          eventRevenue: 0,
          accessoryRevenue: 0,
          totalRevenue: 0
        };
      }
      dailyRevenue[revenueDate].deviceRevenue += deviceRev;
      dailyRevenue[revenueDate].foodRevenue += foodRev;
      dailyRevenue[revenueDate].accessoryRevenue += bookingAccessoryRev;
      dailyRevenue[revenueDate].totalRevenue += revenue;
    });

    const addWalletSaleRevenue = (sale: {
      source: string;
      amount: number;
      date: string;
      paymentMethod: 'cash' | 'card' | 'upi' | 'online';
    }) => {
      if (!Number.isFinite(sale.amount) || sale.amount <= 0 || !sale.date) return;
      totalRevenue += sale.amount;
      walletRevenue += sale.amount;
      if (sale.paymentMethod === 'cash') totalCash += sale.amount;
      else if (sale.paymentMethod === 'card') totalCard += sale.amount;
      else if (sale.paymentMethod === 'upi') totalUpi += sale.amount;
      else totalOnline += sale.amount;

      if (!sourceBreakdown[sale.source]) {
        sourceBreakdown[sale.source] = {
          source: sale.source,
          totalRevenue: 0,
          bookingCount: 0,
          transactionCount: 0,
        };
      }
      sourceBreakdown[sale.source].totalRevenue += sale.amount;
      sourceBreakdown[sale.source].transactionCount += 1;

      if (!dailyRevenue[sale.date]) {
        dailyRevenue[sale.date] = {
          date: sale.date,
          deviceRevenue: 0,
          foodRevenue: 0,
          walletRevenue: 0,
          eventRevenue: 0,
          accessoryRevenue: 0,
          totalRevenue: 0,
        };
      }
      dailyRevenue[sale.date].walletRevenue += sale.amount;
      dailyRevenue[sale.date].totalRevenue += sale.amount;
    };

    const addEventPaymentRevenue = (payment: any) => {
      const amount = Number(payment.amount || 0) * (payment.entry_type === 'refund' ? -1 : 1);
      if (!Number.isFinite(amount) || amount === 0 || !payment.paid_at) return;
      const date = arenaDate(new Date(payment.paid_at));
      totalRevenue += amount;
      eventRevenue += amount;
      if (payment.payment_method === 'cash') totalCash += amount;
      else if (payment.payment_method === 'card') totalCard += amount;
      else if (payment.payment_method === 'upi') totalUpi += amount;
      else if (payment.payment_method === 'online') totalOnline += amount;

      const source = 'event_registration';
      if (!sourceBreakdown[source]) sourceBreakdown[source] = { source, totalRevenue: 0, bookingCount: 0, transactionCount: 0 };
      sourceBreakdown[source].totalRevenue += amount;
      sourceBreakdown[source].transactionCount += 1;

      if (!dailyRevenue[date]) dailyRevenue[date] = {
        date, deviceRevenue: 0, foodRevenue: 0, walletRevenue: 0, eventRevenue: 0, accessoryRevenue: 0, totalRevenue: 0,
      };
      dailyRevenue[date].eventRevenue += amount;
      dailyRevenue[date].totalRevenue += amount;
    };

    const addAccessorySaleRevenue = (sale: any) => {
      const amount = Number(sale.paid_amount || 0);
      const date = String(sale.sale_date || '');
      if (!Number.isFinite(amount) || amount < 0 || !date) return;
      totalDiscountsGiven += Number(sale.discount_amount || 0);
      totalRevenue += amount;
      accessoryRevenue += amount;
      const splitCash = Number(sale.cash_amount || 0);
      const splitCard = Number(sale.card_amount || 0);
      const splitUpi = Number(sale.upi_amount || 0);
      const splitOther = Number(sale.other_amount || 0);
      if (splitCash + splitCard + splitUpi + splitOther > 0) {
        totalCash += splitCash;
        totalCard += splitCard;
        totalUpi += splitUpi;
      } else {
        if (sale.payment_method === 'cash') totalCash += amount;
        else if (sale.payment_method === 'card') totalCard += amount;
        else if (sale.payment_method === 'upi') totalUpi += amount;
      }

      const source = 'snooker_accessory_sales';
      if (!sourceBreakdown[source]) sourceBreakdown[source] = { source, totalRevenue: 0, bookingCount: 0, transactionCount: 0 };
      sourceBreakdown[source].totalRevenue += amount;
      sourceBreakdown[source].transactionCount += 1;

      if (!dailyRevenue[date]) dailyRevenue[date] = {
        date, deviceRevenue: 0, foodRevenue: 0, walletRevenue: 0, eventRevenue: 0, accessoryRevenue: 0, totalRevenue: 0,
      };
      dailyRevenue[date].accessoryRevenue += amount;
      dailyRevenue[date].totalRevenue += amount;
    };

    walletOnlineSales.forEach((sale: any) => addWalletSaleRevenue({
      source: 'wallet_online',
      amount: Number(sale.amount),
      date: arenaDate(new Date(sale.paid_at)),
      paymentMethod: 'online',
    }));
    walletAdminSales.forEach((sale: any) => {
      const method = sale.sale_payment_method;
      if (method !== 'cash' && method !== 'card' && method !== 'upi') return;
      addWalletSaleRevenue({
        source: 'wallet_admin',
        amount: Number(sale.paid_amount),
        date: arenaDate(new Date(sale.created_at)),
        paymentMethod: method,
      });
    });
    eventPayments.forEach(addEventPaymentRevenue);
    accessorySalesInRange.forEach(addAccessorySaleRevenue);

    const sourceBreakdownArray = Object.values(sourceBreakdown)
      .sort((a, b) => b.totalRevenue - a.totalRevenue);

    const dailyRevenueArray = Object.values(dailyRevenue)
      .sort((a, b) => a.date.localeCompare(b.date));

    return {
      success: true,
      summary: {
        totalRevenue,
        deviceRevenue,
        foodRevenue,
        walletRevenue,
        eventRevenue,
        accessoryRevenue,
        totalDiscountsGiven,
        walletTopUps: walletOnlineSales.length + walletAdminSales.length,
        // Bookings that produced revenue. Left as it was, on purpose: the
        // Overview tab reads this through getDashboardSummary, and revenue per
        // booking must not be divided by bookings that paid nothing.
        totalBookings: revenueBookings.length,
        paidBookings: paidBookingCount,
        partialBookings: partialBookingCount,
        pendingBookings: pendingBookingCount,
        /**
         * Denominator for the Payment Status bars.
         *
         * The three counts above and nothing else, so the bars always fill to a
         * whole. It used to be every non-cancelled row in range, which included
         * ten abandoned slot holds - so three bars covering fifteen real
         * bookings were drawn as fractions of twenty-six.
         */
        paymentStatusTotal: billed.length,
        /** Still owed across partial and unpaid bookings. */
        outstandingAmount: outstanding,
        /**
         * Bookings called off in this period, and what had been collected on
         * them before they were. Neither figure is part of the revenue above:
         * they say what left it.
         */
        cancelledBookings: cancelledData.length,
        cancelledCollected: refunds.collected,
        /** Already handed back, and therefore closed. */
        cancelledRefunded: refunds.refunded,
        /** Still held for a session nobody played - the figure to act on. */
        cancelledAwaitingRefund: refunds.awaitingRefund,
        /**
         * Money received beyond what any booking was charged. Normally zero;
         * anything here means device + food revenue will not add up to the total,
         * and the booking behind it wants looking at.
         */
        unallocatedRevenue,
        averageRevenuePerBooking: revenueBookings.length ? bookingRevenue / revenueBookings.length : 0,
        deviceRevenuePercentage: totalRevenue ? (deviceRevenue / totalRevenue) * 100 : 0,
        walletRevenuePercentage: totalRevenue ? (walletRevenue / totalRevenue) * 100 : 0,
        eventRevenuePercentage: totalRevenue ? (eventRevenue / totalRevenue) * 100 : 0,
        accessoryRevenuePercentage: totalRevenue ? (accessoryRevenue / totalRevenue) * 100 : 0,
        // Payment method breakdown
        totalCash,
        totalCard,
        totalUpi,
        totalOnline,
        cashPercentage: totalRevenue ? (totalCash / totalRevenue) * 100 : 0,
        cardPercentage: totalRevenue ? (totalCard / totalRevenue) * 100 : 0,
        upiPercentage: totalRevenue ? (totalUpi / totalRevenue) * 100 : 0,
        onlinePercentage: totalRevenue ? (totalOnline / totalRevenue) * 100 : 0,
        foodRevenuePercentage: totalRevenue ? (foodRevenue / totalRevenue) * 100 : 0
      },
      sourceBreakdown: sourceBreakdownArray,
      dailyRevenue: dailyRevenueArray,
      recentTransactions: activeData.slice(0, 20)
    };
  } catch (err: any) {
    console.error("Get revenue reports error:", err);
    return { success: false, error: err.message };
  }
}

/** Revenue by arena calendar month for a selected month range. */
export async function getMonthlyRevenueReports(fromMonth?: string, toMonth?: string) {
  await requireAdminOrStaffPermission("reportsEnabled");

  try {
    const today = arenaDate(new Date());
    const [todayYear, todayMonth, todayDay] = today.split("-").map(Number);
    const defaultTo = today.slice(0, 7);
    const defaultFromDate = new Date(Date.UTC(todayYear, todayMonth - 12, 1));
    const fromKey = fromMonth || `${defaultFromDate.getUTCFullYear()}-${String(defaultFromDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const toKey = toMonth || defaultTo;
    const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
    if (!monthPattern.test(fromKey) || !monthPattern.test(toKey) || fromKey > toKey) {
      return { success: false, error: "Choose a valid month range." };
    }
    const [fromYear, fromNumber] = fromKey.split("-").map(Number);
    const [toYear, toNumber] = toKey.split("-").map(Number);
    const monthCount = (toYear - fromYear) * 12 + toNumber - fromNumber + 1;
    if (monthCount > 60) {
      return { success: false, error: "Choose a range of 60 months or less." };
    }
    const firstMonth = new Date(Date.UTC(fromYear, fromNumber - 1, 1));
    const comparisonStart = new Date(Date.UTC(fromYear, fromNumber - 2, 1));
    const lastMonth = new Date(Date.UTC(toYear, toNumber, 0));
    const dateFrom = `${comparisonStart.getUTCFullYear()}-${String(comparisonStart.getUTCMonth() + 1).padStart(2, "0")}-01`;
    const selectedEndDate = `${toKey}-${String(lastMonth.getUTCDate()).padStart(2, "0")}`;
    const dateTo = toKey === defaultTo && today < selectedEndDate ? today : selectedEndDate;

    const report = await getRevenueReports({ dateFrom, dateTo });
    if (!report.success) return { success: false as const, error: "Could not load revenue data for this month range." };

    const months = Array.from({ length: monthCount }, (_, index) => {
      const date = new Date(Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() + index, 1));
      const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
      return {
        month: key,
        label: date.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" }),
        year: date.getUTCFullYear(),
        totalRevenue: 0,
        deviceRevenue: 0,
        foodRevenue: 0,
        walletRevenue: 0,
        eventRevenue: 0,
        accessoryRevenue: 0,
      };
    });
    const byMonth = new Map(months.map((item) => [item.month, item]));

    for (const dayRevenue of report.dailyRevenue || []) {
      const bucket = byMonth.get(dayRevenue.date.slice(0, 7));
      if (!bucket) continue;
      bucket.totalRevenue += Number(dayRevenue.totalRevenue || 0);
      bucket.deviceRevenue += Number(dayRevenue.deviceRevenue || 0);
      bucket.foodRevenue += Number(dayRevenue.foodRevenue || 0);
      bucket.walletRevenue += Number(dayRevenue.walletRevenue || 0);
      bucket.eventRevenue += Number(dayRevenue.eventRevenue || 0);
      bucket.accessoryRevenue += Number(dayRevenue.accessoryRevenue || 0);
    }

    const currentKey = toKey;
    const previousDate = new Date(Date.UTC(toYear, toNumber - 2, 1));
    const previousKey = `${previousDate.getUTCFullYear()}-${String(previousDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const isCurrentMonth = currentKey === defaultTo;
    const comparisonDays = isCurrentMonth ? todayDay : lastMonth.getUTCDate();
    const selectedMonthRevenue = byMonth.get(currentKey)?.totalRevenue || 0;
    const currentToDate = isCurrentMonth ? (report.dailyRevenue || [])
      .filter((item: any) => item.date.slice(0, 7) === currentKey)
      .reduce((sum: number, item: any) => sum + Number(item.totalRevenue || 0), 0) : selectedMonthRevenue;
    const previousToDate = (report.dailyRevenue || [])
      .filter((item: any) => item.date.slice(0, 7) === previousKey && Number(item.date.slice(8, 10)) <= comparisonDays)
      .reduce((sum: number, item: any) => sum + Number(item.totalRevenue || 0), 0);
    const changePercent = previousToDate > 0
      ? ((currentToDate - previousToDate) / previousToDate) * 100
      : null;

    return {
      success: true,
      months,
      currentMonth: currentKey,
      currentMonthDays: comparisonDays,
      fromMonth: fromKey,
      toMonth: toKey,
      isCurrentMonth,
      changePercent,
      currentToDate,
      previousToDate,
      previousMonth: previousKey,
      totalRevenue: months.reduce((sum, item) => sum + item.totalRevenue, 0),
    };
  } catch (err: any) {
    console.error("Get monthly revenue reports error:", err);
    return { success: false, error: err.message };
  }
}

// Accessories Reports
export async function getAccessoriesReports(filters?: ReportFilters) {
  await requireAdminOrStaffPermission("reportsEnabled");

  try {
    const [directResult, bookingResult, catalogResult] = await Promise.all([
      supabaseAdmin
        .from("accessory_sales")
        .select(`
          id,
          sale_number,
          customer_name,
          customer_phone,
          accessory_id,
          product_name,
          category,
          quantity,
          unit_price,
          discount_amount,
          total_amount,
          paid_amount,
          payment_method,
          payment_status,
          sale_date,
          created_at
        `)
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("bookings")
        .select(`
          id,
          booking_number,
          customer_name,
          customer_phone,
          device_subtotal,
          food_subtotal,
          accessories_subtotal,
          subscription_discount,
          promo_discount,
          happy_hour_discount,
          hour_pass_discount,
          manual_discount,
          amount_paid,
          wallet_amount,
          status,
          payment_status,
          created_at,
          updated_at,
          checked_in_at,
          booking_device_slots(slot_date),
          payment_groups(paid_at),
          booking_accessory_items(
            id,
            accessory_id,
            item_name,
            item_category,
            player_name,
            quantity,
            unit_price,
            line_total,
            created_at
          )
        `)
        .neq("status", "cancelled")
        .gt("accessories_subtotal", 0)
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("snooker_accessories")
        .select("id, name, category, inventory_rate"),
    ]);

    if (directResult.error) throw directResult.error;
    if (bookingResult.error) throw bookingResult.error;
    if (catalogResult.error) throw catalogResult.error;

    const costById = new Map<string, number>();
    const costByNameCategory = new Map<string, number>();
    for (const product of catalogResult.data || []) {
      const rate = Math.max(0, Number(product.inventory_rate || 0));
      if (product.id) costById.set(String(product.id), rate);
      const nameKey = `${String(product.name || "").trim().toLowerCase()}::${String(product.category || "").trim().toLowerCase()}`;
      const nameOnlyKey = String(product.name || "").trim().toLowerCase();
      if (!costByNameCategory.has(nameKey)) costByNameCategory.set(nameKey, rate);
      if (!costByNameCategory.has(nameOnlyKey)) costByNameCategory.set(nameOnlyKey, rate);
    }

    const resolveInventoryRate = (
      accessoryId: string | null | undefined,
      itemName: string | null | undefined,
      category: string | null | undefined
    ): number => {
      if (accessoryId && costById.has(String(accessoryId))) {
        return costById.get(String(accessoryId)) || 0;
      }
      const nameOnly = String(itemName || "").trim().toLowerCase();
      const nameCat = `${nameOnly}::${String(category || "").trim().toLowerCase()}`;
      if (costByNameCategory.has(nameCat)) return costByNameCategory.get(nameCat) || 0;
      if (costByNameCategory.has(nameOnly)) return costByNameCategory.get(nameOnly) || 0;
      return 0;
    };

    const directSales = (directResult.data || []).filter((sale: any) => {
      if (!filters?.dateFrom && !filters?.dateTo) return true;
      const date = String(
        sale.sale_date || (sale.created_at ? arenaDate(new Date(sale.created_at)) : "")
      );
      if (!date) return false;
      if (filters.dateFrom && date < filters.dateFrom) return false;
      if (filters.dateTo && date > filters.dateTo) return false;
      return true;
    });

    const bookingSales = (bookingResult.data || []).filter((booking: any) => {
      if (!filters?.dateFrom && !filters?.dateTo) return true;
      const date = bookingRevenueDate(booking);
      if (!date) return false;
      if (filters.dateFrom && date < filters.dateFrom) return false;
      if (filters.dateTo && date > filters.dateTo) return false;
      return true;
    });

    const itemStats: Record<string, {
      itemName: string;
      category: string;
      totalQuantity: number;
      totalRevenue: number;
      totalCost: number;
      totalProfit: number;
      profitMarginPercent: number;
      markupPercent: number;
      orderCount: number;
      directQuantity: number;
      bookingQuantity: number;
    }> = {};

    const categoryStats: Record<string, {
      category: string;
      totalQuantity: number;
      totalRevenue: number;
      totalCost: number;
      totalProfit: number;
      profitMarginPercent: number;
      markupPercent: number;
      itemNames: Set<string>;
    }> = {};

    let directRevenue = 0;
    let bookingRevenue = 0;
    let totalBilled = 0;
    let totalCost = 0;
    let directCost = 0;
    let bookingCost = 0;
    let directItemsSold = 0;
    let bookingItemsSold = 0;
    let totalDiscountsGiven = 0;
    let outstandingAmount = 0;
    let paidCount = 0;
    let partialCount = 0;
    let unpaidCount = 0;
    let missingInventoryRateCount = 0;

    const recentSales: Array<{
      id: string;
      saleNumber: string;
      source: "shop" | "booking";
      customerName: string;
      itemName: string;
      category: string;
      quantity: number;
      unitInventoryRate: number;
      inventoryCost: number;
      totalAmount: number;
      paidAmount: number;
      profitAmount: number;
      profitMarginPercent: number;
      markupPercent: number;
      paymentStatus: string;
      paymentMethod: string | null;
      saleDate: string;
      createdAt: string;
    }> = [];

    const recordStat = (
      itemName: string,
      category: string,
      quantity: number,
      revenue: number,
      cost: number,
      source: "shop" | "booking"
    ) => {
      const key = itemName.trim() || "Unknown Accessory";
      const cat = category.trim() || "Other";

      if (!itemStats[key]) {
        itemStats[key] = {
          itemName: key,
          category: cat,
          totalQuantity: 0,
          totalRevenue: 0,
          totalCost: 0,
          totalProfit: 0,
          profitMarginPercent: 0,
          markupPercent: 0,
          orderCount: 0,
          directQuantity: 0,
          bookingQuantity: 0,
        };
      }
      itemStats[key].totalQuantity += quantity;
      itemStats[key].totalRevenue += revenue;
      itemStats[key].totalCost += cost;
      itemStats[key].orderCount += 1;
      if (source === "shop") {
        itemStats[key].directQuantity += quantity;
      } else {
        itemStats[key].bookingQuantity += quantity;
      }

      if (!categoryStats[cat]) {
        categoryStats[cat] = {
          category: cat,
          totalQuantity: 0,
          totalRevenue: 0,
          totalCost: 0,
          totalProfit: 0,
          profitMarginPercent: 0,
          markupPercent: 0,
          itemNames: new Set<string>(),
        };
      }
      categoryStats[cat].totalQuantity += quantity;
      categoryStats[cat].totalRevenue += revenue;
      categoryStats[cat].totalCost += cost;
      categoryStats[cat].itemNames.add(key);
    };

    for (const sale of directSales as any[]) {
      const qty = Math.max(0, Number(sale.quantity || 0));
      const total = Math.max(0, Number(sale.total_amount || 0));
      const paid = Math.max(0, Number(sale.paid_amount || 0));
      const discount = Math.max(0, Number(sale.discount_amount || 0));
      const due = Math.max(0, total - paid);
      const unitInventoryRate = resolveInventoryRate(
        sale.accessory_id,
        sale.product_name,
        sale.category
      );
      if (qty > 0 && unitInventoryRate <= 0) {
        missingInventoryRateCount += 1;
      }
      const inventoryCost = unitInventoryRate * qty;

      directRevenue += paid;
      totalBilled += total;
      directCost += inventoryCost;
      totalCost += inventoryCost;
      directItemsSold += qty;
      totalDiscountsGiven += discount;
      outstandingAmount += due;

      if (sale.payment_status === "paid") paidCount += 1;
      else if (sale.payment_status === "partial") partialCount += 1;
      else unpaidCount += 1;

      recordStat(
        sale.product_name || "Accessory",
        sale.category || "Other",
        qty,
        paid,
        inventoryCost,
        "shop"
      );

      const saleProfit = total - inventoryCost;
      const saleMargin = total > 0 ? (saleProfit / total) * 100 : 0;
      const saleMarkup = inventoryCost > 0 ? (saleProfit / inventoryCost) * 100 : 0;

      recentSales.push({
        id: sale.id,
        saleNumber: sale.sale_number,
        source: "shop",
        customerName: sale.customer_name || "Walk-in",
        itemName: sale.product_name || "Accessory",
        category: sale.category || "Other",
        quantity: qty,
        unitInventoryRate,
        inventoryCost,
        totalAmount: total,
        paidAmount: paid,
        profitAmount: saleProfit,
        profitMarginPercent: saleMargin,
        markupPercent: saleMarkup,
        paymentStatus: sale.payment_status || (due <= 0.01 ? "paid" : paid > 0 ? "partial" : "unpaid"),
        paymentMethod: sale.payment_method || null,
        saleDate: String(
          sale.sale_date || (sale.created_at ? arenaDate(new Date(sale.created_at)) : "")
        ),
        createdAt: sale.created_at || "",
      });
    }

    let collectedBookingCount = 0;
    for (const booking of bookingSales as any[]) {
      const split = revenueSplit(moneyOf(booking));
      const collected = split.accessoriesCollected;
      const due = split.accessoriesOutstanding;
      outstandingAmount += due;
      totalBilled += split.accessoriesCharged;
      totalDiscountsGiven += Math.max(
        0,
        Number(booking.accessories_subtotal || 0) - split.accessoriesCharged
      );

      if (collected <= 0 && due <= 0) continue;

      const items = booking.booking_accessory_items || [];
      const bookingDate = bookingRevenueDate(booking) || "";

      if (collected > 0) {
        collectedBookingCount += 1;
        bookingRevenue += collected;
      }

      const totalLineTotal = items.reduce(
        (sum: number, item: any) => sum + Math.max(0, Number(item.line_total || 0)),
        0
      );

      if (items.length === 0) {
        if (collected > 0) {
          recordStat("Booking Accessories", "Other", 1, collected, 0, "booking");
          bookingItemsSold += 1;
        }
        continue;
      }

      for (const item of items) {
        const qty = Math.max(0, Number(item.quantity || 0));
        const lineTotal = Math.max(0, Number(item.line_total || 0));
        const share = totalLineTotal > 0 ? lineTotal / totalLineTotal : 1 / items.length;
        const itemCollected = collected * share;
        const itemCharged = split.accessoriesCharged * share;
        const unitInventoryRate = resolveInventoryRate(
          item.accessory_id,
          item.item_name,
          item.item_category
        );
        if (qty > 0 && unitInventoryRate <= 0) {
          missingInventoryRateCount += 1;
        }
        const inventoryCost = unitInventoryRate * qty;

        bookingItemsSold += qty;
        bookingCost += inventoryCost;
        totalCost += inventoryCost;
        recordStat(
          item.item_name || "Accessory",
          item.item_category || "Other",
          qty,
          itemCollected,
          inventoryCost,
          "booking"
        );

        const itemProfit = itemCharged - inventoryCost;
        const itemMargin = itemCharged > 0 ? (itemProfit / itemCharged) * 100 : 0;
        const itemMarkup = inventoryCost > 0 ? (itemProfit / inventoryCost) * 100 : 0;

        const playerName = String(item.player_name || "").trim();
        const bookingCustomer = String(booking.customer_name || "").trim();
        const customerName =
          playerName && bookingCustomer && playerName.toLowerCase() !== bookingCustomer.toLowerCase()
            ? `${playerName} (${bookingCustomer})`
            : playerName || bookingCustomer || "Walk-in";

        recentSales.push({
          id: item.id,
          saleNumber: booking.booking_number || "Booking",
          source: "booking",
          customerName,
          itemName: item.item_name || "Accessory",
          category: item.item_category || "Other",
          quantity: qty,
          unitInventoryRate,
          inventoryCost,
          totalAmount: itemCharged,
          paidAmount: itemCollected,
          profitAmount: itemProfit,
          profitMarginPercent: itemMargin,
          markupPercent: itemMarkup,
          paymentStatus: itemCollected >= itemCharged - 0.01 ? "paid" : itemCollected > 0 ? "partial" : "unpaid",
          paymentMethod: null,
          saleDate: bookingDate,
          createdAt: item.created_at || booking.created_at || "",
        });
      }
    }

    const totalRevenue = directRevenue + bookingRevenue;
    const totalProfit = totalRevenue - totalCost;
    const profitMarginPercent = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;
    const markupPercent = totalCost > 0 ? (totalProfit / totalCost) * 100 : 0;
    const projectedProfit = totalBilled - totalCost;
    const projectedProfitMarginPercent = totalBilled > 0 ? (projectedProfit / totalBilled) * 100 : 0;
    const totalItemsSold = directItemsSold + bookingItemsSold;
    const totalSales = directSales.length + collectedBookingCount;

    const topItems = Object.values(itemStats)
      .map((entry) => {
        const profit = entry.totalRevenue - entry.totalCost;
        return {
          ...entry,
          totalProfit: profit,
          profitMarginPercent: entry.totalRevenue > 0 ? (profit / entry.totalRevenue) * 100 : 0,
          markupPercent: entry.totalCost > 0 ? (profit / entry.totalCost) * 100 : 0,
        };
      })
      .sort((a, b) => b.totalRevenue - a.totalRevenue || b.totalQuantity - a.totalQuantity)
      .slice(0, 10);

    const categoryBreakdown = Object.values(categoryStats)
      .map((entry) => {
        const profit = entry.totalRevenue - entry.totalCost;
        return {
          category: entry.category,
          totalQuantity: entry.totalQuantity,
          totalRevenue: entry.totalRevenue,
          totalCost: entry.totalCost,
          totalProfit: profit,
          profitMarginPercent: entry.totalRevenue > 0 ? (profit / entry.totalRevenue) * 100 : 0,
          markupPercent: entry.totalCost > 0 ? (profit / entry.totalCost) * 100 : 0,
          itemCount: entry.itemNames.size,
        };
      })
      .sort((a, b) => b.totalRevenue - a.totalRevenue || b.totalQuantity - a.totalQuantity);

    recentSales.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return {
      success: true,
      summary: {
        totalRevenue,
        totalBilled,
        directRevenue,
        bookingRevenue,
        totalCost,
        directCost,
        bookingCost,
        totalProfit,
        profitMarginPercent,
        markupPercent,
        projectedProfit,
        projectedProfitMarginPercent,
        missingInventoryRateCount,
        totalItemsSold,
        directItemsSold,
        bookingItemsSold,
        totalSales,
        directSalesCount: directSales.length,
        bookingSalesCount: collectedBookingCount,
        averageOrderValue: totalSales > 0 ? totalRevenue / totalSales : 0,
        totalDiscountsGiven,
        outstandingAmount,
        paidCount,
        partialCount,
        unpaidCount,
      },
      topItems,
      categoryBreakdown,
      recentSales: recentSales.slice(0, 25),
    };
  } catch (err: any) {
    console.error("Get accessories reports error:", err);
    return { success: false, error: err.message };
  }
}

// Dashboard Summary (Overview)
export async function getDashboardSummary(filters?: ReportFilters) {
  await requireAdminOrStaffPermission("reportsEnabled");

  try {
    const [foodResult, accessoriesResult, deviceResult, revenueResult] = await Promise.all([
      getFoodReports(filters),
      getAccessoriesReports(filters),
      getDeviceReports(filters),
      getRevenueReports(filters)
    ]);

    if (!foodResult.success || !accessoriesResult.success || !deviceResult.success || !revenueResult.success) {
      throw new Error("Failed to fetch dashboard data");
    }

    return {
      success: true,
      summary: {
        totalRevenue: revenueResult.summary?.totalRevenue || 0,
        deviceRevenue: revenueResult.summary?.deviceRevenue || 0,
        foodRevenue: revenueResult.summary?.foodRevenue || 0,
        walletRevenue: revenueResult.summary?.walletRevenue || 0,
        eventRevenue: revenueResult.summary?.eventRevenue || 0,
        accessoryRevenue: revenueResult.summary?.accessoryRevenue || 0,
        totalDiscountsGiven: revenueResult.summary?.totalDiscountsGiven || 0,
        totalBookings: revenueResult.summary?.totalBookings || 0,
        averageRevenuePerBooking: revenueResult.summary?.averageRevenuePerBooking || 0,
        totalFoodOrders: foodResult.summary?.totalOrders || 0,
        totalItemsSold: foodResult.summary?.totalItemsSold || 0,
        totalAccessorySales: accessoriesResult.summary?.totalSales || 0,
        totalAccessoryItemsSold: accessoriesResult.summary?.totalItemsSold || 0,
        totalHoursBooked: deviceResult.summary?.totalHours || 0,
        // What was called off, so the overview says why the takings are what
        // they are rather than leaving a gap nobody can account for.
        cancelledBookings: revenueResult.summary?.cancelledBookings || 0,
        cancelledCollected: revenueResult.summary?.cancelledCollected || 0,
        cancelledAwaitingRefund: revenueResult.summary?.cancelledAwaitingRefund || 0
      }
    };
  } catch (err: any) {
    console.error("Get dashboard summary error:", err);
    return { success: false, error: err.message };
  }
}

// ============================================
// EXPENSE MANAGEMENT ACTIONS
// ============================================

export interface Expense {
  id: string;
  date: string;
  description: string;
  amount: number;
  category: 'operational' | 'capital';
  created_at: string;
  created_by: string | null;
  created_by_role?: 'admin' | 'staff' | null;
  receipt_image_path?: string | null;
  receipt_image_url?: string | null;
  expense_group?: string | null;
  subcategory?: string | null;
  vendor?: string | null;
  gst_applicable?: boolean;
  gstin?: string | null;
  gst_rate?: number | null;
  gst_tax_type?: 'intra_state' | 'inter_state' | null;
  taxable_amount?: number | null;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  payment_method?: string | null;
  payment_status?: 'paid' | 'pending';
  invoice_number?: string | null;
  notes?: string | null;
  asset_category?: string | null;
  asset_name?: string | null;
  brand_model?: string | null;
  serial_number?: string | null;
  warranty_expiry?: string | null;
  asset_location?: string | null;
  asset_status?: 'active' | 'sold' | 'scrapped' | null;
}

export interface ExpenseFilters {
  dateFrom?: string;
  dateTo?: string;
  category?: 'operational' | 'capital' | 'all';
}

export async function getExpenses(filters?: ExpenseFilters) {
  await requireAdminOrStaffPermission("reportsEnabled");

  try {
    let query = supabaseAdmin
      .from("expenses")
      .select("*")
      .order("date", { ascending: false });

    if (filters?.dateFrom) {
      query = query.gte("date", filters.dateFrom);
    }
    if (filters?.dateTo) {
      query = query.lte("date", filters.dateTo);
    }
    if (filters?.category && filters.category !== 'all') {
      query = query.eq("category", filters.category);
    }

    const { data, error } = await query;

    if (error) throw error;

    const expenses = data || [];
    const receiptPaths = expenses
      .map((expense: any) => expense.receipt_image_path as string | null)
      .filter((path: string | null): path is string => Boolean(path));
    const receiptUrls = new Map<string, string>();
    for (let index = 0; index < receiptPaths.length; index += 100) {
      const paths = receiptPaths.slice(index, index + 100);
      const { data: signedReceipts, error: signedReceiptsError } = await supabaseAdmin.storage
        .from("expense-receipts")
        .createSignedUrls(paths, 15 * 60);
      if (signedReceiptsError) {
        console.error("Could not create signed expense receipt links:", signedReceiptsError);
        continue;
      }
      for (const receipt of signedReceipts || []) {
        if (receipt.path && receipt.signedUrl) receiptUrls.set(receipt.path, receipt.signedUrl);
      }
    }

    return {
      success: true,
      expenses: expenses.map((expense: any) => {
        const { receipt_image_path } = expense;
        return {
          ...expense,
          receipt_image_url: receipt_image_path ? receiptUrls.get(receipt_image_path) || null : null,
        };
      }),
    };
  } catch (error: any) {
    return { success: false, error: error.message, expenses: [] };
  }
}

/** Recent expenses visible on the Add Expense page. */
export async function getMyExpenses() {
  await requireStaff();

  try {
    const { data, error } = await supabaseAdmin
      .from("expenses")
      .select("*")
      .order("date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;

    const expenses = data || [];
    const receiptPaths = expenses
      .map((expense: any) => expense.receipt_image_path as string | null)
      .filter((path: string | null): path is string => Boolean(path));
    const signedUrls = new Map<string, string>();
    if (receiptPaths.length) {
      const { data: signedReceipts, error: signedError } = await supabaseAdmin.storage
        .from("expense-receipts")
        .createSignedUrls(receiptPaths, 15 * 60);
      if (signedError) {
        console.error("Could not create signed links for the caller's receipts:", signedError);
      } else {
        for (const receipt of signedReceipts || []) {
          if (receipt.path && receipt.signedUrl) signedUrls.set(receipt.path, receipt.signedUrl);
        }
      }
    }

    return {
      success: true,
      expenses: expenses.map((expense: any) => {
        const { receipt_image_path, ...ownExpense } = expense;
        return {
          ...ownExpense,
          receipt_image_url: receipt_image_path ? signedUrls.get(receipt_image_path) || null : null,
        };
      }),
    };
  } catch (error: any) {
    console.error("Could not load the caller's expense submissions:", error);
    return { success: false, error: "Could not load your submitted expenses.", expenses: [] };
  }
}

function prepareExpenseRecord(expense: ExpenseSubmissionInput):
  | { success: true; record: Record<string, unknown> }
  | { success: false; error: string } {
  if (!expense || typeof expense !== "object") return { success: false, error: "Enter the expense details." };
  const dateValue = typeof expense.date === "string" ? expense.date : "";
  const parsedDate = new Date(`${dateValue}T00:00:00.000Z`);
  const description = typeof expense.description === "string" ? expense.description.trim() : "";
  const vendor = typeof expense.vendor === "string" ? expense.vendor.trim() : "";
  const taxableAmount = Number(expense.taxableAmount);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== dateValue) {
    return { success: false, error: "Choose a valid expense date." };
  }
  if (!description || description.length > 500) return { success: false, error: "Enter a description up to 500 characters." };
  if (!vendor || vendor.length > 200) return { success: false, error: "Enter the vendor or person paid." };
  if (!Number.isFinite(taxableAmount) || taxableAmount <= 0) return { success: false, error: "Enter an amount greater than zero." };
  if (expense.category !== "operational" && expense.category !== "capital") return { success: false, error: "Choose OpEx or CapEx." };

  const group = expense.expenseGroup?.trim() || "";
  const subcategory = expense.subcategory?.trim() || "";
  const assetCategory = expense.assetCategory?.trim() || "";
  const assetName = expense.assetName?.trim() || "";
  if (expense.category === "operational") {
    if (!(group in OPERATING_EXPENSE_GROUPS)) return { success: false, error: "Choose an operating expense category." };
    if (!(OPERATING_EXPENSE_GROUPS as Record<string, readonly string[]>)[group]?.includes(subcategory)) {
      return { success: false, error: "Choose a valid subcategory for the selected expense category." };
    }
  } else {
    if (!(CAPITAL_ASSET_CATEGORIES as readonly string[]).includes(assetCategory)) return { success: false, error: "Choose a valid asset category." };
    if (!assetName || assetName.length > 200) return { success: false, error: "Enter the asset name." };
  }

  const paymentMethods = ["Cash", "UPI", "Card", "Bank transfer", "Other"];
  if (!paymentMethods.includes(expense.paymentMethod)) return { success: false, error: "Choose a valid payment method." };
  if (expense.paymentStatus !== "paid" && expense.paymentStatus !== "pending") return { success: false, error: "Choose a payment status." };
  if (typeof expense.gstApplicable !== "boolean") return { success: false, error: "Choose whether GST applies." };

  let gstRate: number | null = null;
  let gstTaxType: "intra_state" | "inter_state" | null = null;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;
  let gstTotal = 0;
  const gstin = expense.gstin?.trim().toUpperCase() || null;
  if (expense.gstApplicable) {
    if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) return { success: false, error: "Enter a valid 15-character GSTIN or leave it blank." };
    if (expense.gstRate !== null && expense.gstRate !== undefined) {
      gstRate = Number(expense.gstRate);
      if (![5, 12, 18, 28].includes(gstRate)) return { success: false, error: "Choose a supported GST rate." };
      if (gstRate > 0) {
        if (expense.gstTaxType !== "intra_state" && expense.gstTaxType !== "inter_state") return { success: false, error: "Choose the GST tax type." };
        gstTaxType = expense.gstTaxType;
        gstTotal = Math.round(taxableAmount * gstRate) / 100;
        if (gstTaxType === "intra_state") {
          cgstAmount = Math.round(gstTotal / 2 * 100) / 100;
          sgstAmount = Math.round((gstTotal - cgstAmount) * 100) / 100;
        } else {
          igstAmount = gstTotal;
        }
      }
    }
  }

  const money = (value: number) => Math.round(value * 100) / 100;
  const warrantyExpiry = expense.category === "capital" ? expense.warrantyExpiry || null : null;
  if (warrantyExpiry) {
    const parsedExpiry = new Date(`${warrantyExpiry}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(warrantyExpiry) || Number.isNaN(parsedExpiry.getTime()) || parsedExpiry.toISOString().slice(0, 10) !== warrantyExpiry) {
      return { success: false, error: "Choose a valid warranty expiry date." };
    }
  }

  return {
    success: true,
    record: {
      date: dateValue,
      description,
      amount: money(taxableAmount + gstTotal),
      category: expense.category,
      expense_group: expense.category === "operational" ? group : null,
      subcategory: expense.category === "operational" ? subcategory : null,
      vendor,
      gst_applicable: expense.gstApplicable,
      gstin: expense.gstApplicable ? gstin : null,
      gst_rate: expense.gstApplicable ? gstRate : null,
      gst_tax_type: gstTaxType,
      taxable_amount: money(taxableAmount),
      cgst_amount: cgstAmount,
      sgst_amount: sgstAmount,
      igst_amount: igstAmount,
      payment_method: expense.paymentMethod,
      payment_status: expense.paymentStatus,
      invoice_number: expense.invoiceNumber?.trim() || null,
      notes: expense.notes?.trim() || null,
      asset_category: expense.category === "capital" ? assetCategory : null,
      asset_name: expense.category === "capital" ? assetName : null,
      brand_model: expense.category === "capital" ? expense.brandModel?.trim() || null : null,
      serial_number: expense.category === "capital" ? expense.serialNumber?.trim() || null : null,
      warranty_expiry: warrantyExpiry,
      asset_location: expense.category === "capital" ? expense.assetLocation?.trim() || null : null,
      asset_status: expense.category === "capital" ? expense.assetStatus || "active" : null,
    },
  };
}

export async function addExpense(expense: ExpenseSubmissionInput) {
  const actor = await requireAdmin();
  const arenaSettings = await getArenaSettingsForRole(actor.role);
  if (!arenaSettings.expensesEnabled) {
    return { success: false, error: "Expenses are currently disabled in Arena Settings." };
  }
  const prepared = prepareExpenseRecord(expense);
  if (!prepared.success) return prepared;
  const receiptImagePath = expense.receiptImagePath || null;
  if (receiptImagePath && !isExpenseReceiptPathForUser(receiptImagePath, actor.userId)) {
    return { success: false, error: "Choose a receipt uploaded from this account." };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("expenses")
      .insert({
        ...prepared.record,
        created_by: actor.userId,
        created_by_role: actor.role,
        receipt_image_path: receiptImagePath,
      })
      .select()
      .single();

    if (error) throw error;

    return { success: true, expense: data };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

/** Staff may record an expense, but the action returns no ledger data. */
export async function submitStaffExpense(expense: ExpenseSubmissionInput) {
  const actor = await requireStaff();
  const arenaSettings = await getArenaSettingsForRole(actor.role);
  if (!arenaSettings.expensesEnabled) {
    return { success: false, error: "Expenses are currently disabled in Arena Settings." };
  }
  const prepared = prepareExpenseRecord(expense);
  if (!prepared.success) return prepared;
  const receiptImagePath = expense.receiptImagePath || null;
  if (receiptImagePath && !isExpenseReceiptPathForUser(receiptImagePath, actor.userId)) {
    return { success: false, error: "Choose a receipt uploaded from this account." };
  }

  try {
    const { error } = await supabaseAdmin
      .from("expenses")
      .insert({
        ...prepared.record,
        created_by: actor.userId,
        created_by_role: actor.role,
        receipt_image_path: receiptImagePath,
      });
    if (error) throw error;

    return { success: true };
  } catch (error: any) {
    console.error("Staff expense submission error:", error);
    return { success: false, error: "Could not save the expense. Please try again." };
  }
}

const RECEIPT_EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

function isExpenseReceiptPathForUser(path: string, userId: string): boolean {
  const prefix = `${userId}/`;
  return path.startsWith(prefix) && /^[0-9a-f-]{36}\.(jpg|png|webp|avif)$/i.test(path.slice(prefix.length));
}

/** Create a short-lived upload grant for a private receipt image. */
export async function createExpenseReceiptUpload(
  fileType: string,
): Promise<{ success: true; path: string; token: string } | { success: false; error: string }> {
  const actor = await requireStaff();
  const extension = RECEIPT_EXTENSION_BY_TYPE[fileType];
  if (!extension) return { success: false, error: "Choose a JPG, PNG, WebP, or AVIF image." };

  const path = `${actor.userId}/${randomUUID()}.${extension}`;
  const { data, error } = await supabaseAdmin.storage
    .from("expense-receipts")
    .createSignedUploadUrl(path);
  if (error || !data) {
    console.error("Could not create expense receipt upload:", error);
    return { success: false, error: "Could not prepare the receipt upload." };
  }
  return { success: true, path, token: data.token };
}

/** Remove a staff member's unsubmitted receipt if they replace or clear it. */
export async function deleteExpenseReceiptUpload(path: string) {
  const actor = await requireStaff();
  if (typeof path !== "string" || !isExpenseReceiptPathForUser(path, actor.userId)) {
    return { success: false, error: "That receipt cannot be removed from this account." };
  }

  const { data: attachedExpense, error: attachedExpenseError } = await supabaseAdmin
    .from("expenses")
    .select("id")
    .eq("receipt_image_path", path)
    .maybeSingle();
  if (attachedExpenseError) {
    console.error("Could not check whether the receipt is attached:", attachedExpenseError);
    return { success: false, error: "Could not remove the uploaded receipt." };
  }
  if (attachedExpense) {
    return { success: false, error: "This receipt is already attached to a submitted expense." };
  }

  const { error } = await supabaseAdmin.storage.from("expense-receipts").remove([path]);
  if (error) {
    console.error("Could not remove pending expense receipt:", error);
    return { success: false, error: "Could not remove the uploaded receipt." };
  }
  return { success: true };
}

export async function updateExpense(id: string, updates: ExpenseSubmissionInput) {
  const actor = await requireAdmin();
  const prepared = prepareExpenseRecord(updates);
  if (!prepared.success) return prepared;

  try {
    const { data: existing, error: existingError } = await supabaseAdmin
      .from("expenses")
      .select("receipt_image_path")
      .eq("id", id)
      .maybeSingle();
    if (existingError) throw existingError;
    if (!existing) return { success: false, error: "Expense not found." };

    const oldReceiptPath = existing.receipt_image_path as string | null;
    const newReceiptPath = updates.receiptImagePath || null;
    if (newReceiptPath && newReceiptPath !== oldReceiptPath && !isExpenseReceiptPathForUser(newReceiptPath, actor.userId)) {
      return { success: false, error: "Choose a receipt uploaded from this account." };
    }

    const { data, error } = await supabaseAdmin
      .from("expenses")
      .update({
        ...prepared.record,
        receipt_image_path: newReceiptPath,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select()
      .single();

    if (error) throw error;

    if (oldReceiptPath && oldReceiptPath !== newReceiptPath) {
      const { error: receiptError } = await supabaseAdmin.storage
        .from("expense-receipts")
        .remove([oldReceiptPath]);
      if (receiptError) console.error("Could not remove replaced expense receipt:", receiptError);
    }

    return { success: true, expense: data };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function deleteExpense(id: string) {
  await requireAdmin();

  try {
    const { data: expense, error: expenseError } = await supabaseAdmin
      .from("expenses")
      .select("receipt_image_path")
      .eq("id", id)
      .maybeSingle();
    if (expenseError) throw expenseError;

    const { error } = await supabaseAdmin
      .from("expenses")
      .delete()
      .eq("id", id);

    if (error) throw error;

    if (expense?.receipt_image_path) {
      const { error: receiptError } = await supabaseAdmin.storage
        .from("expense-receipts")
        .remove([expense.receipt_image_path]);
      if (receiptError) console.error("Could not remove deleted expense receipt:", receiptError);
    }

    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

// ============================================
// PROFIT & LOSS CALCULATIONS
// ============================================

export async function getProfitAndLoss(filters: { dateFrom: string; dateTo: string }) {
  await requireAdminOrStaffPermission("reportsEnabled");

  try {
    // Get revenue from PAID and PARTIAL bookings (count only amount_paid)
    const { data: allPaidBookings, error: revenueError } = await supabaseAdmin
      .from("bookings")
      .select(`
        device_subtotal,
        food_subtotal,
        accessories_subtotal,
        subscription_discount,
        promo_discount,
        happy_hour_discount,
        hour_pass_discount,
        total_amount,
        amount_paid,
        wallet_amount,
        payment_status,
        created_at,
        updated_at,
        booking_device_slots(slot_date),
        payment_groups(paid_at)
      `)
      .in("payment_status", ["paid", "partial"])
      .neq("status", "cancelled");

    if (revenueError) throw revenueError;

    // Filter by payment date (use paid_at if available, otherwise use updated_at as fallback)
    const paidBookings = (allPaidBookings || []).filter((booking: any) => {
      // Use paid_at from payment_groups, fallback to updated_at, then created_at
      const paidAt = booking.payment_groups?.paid_at || booking.updated_at || booking.created_at;
      if (!paidAt) return false;

      const paidDate = paidAt.split('T')[0];
      return paidDate >= filters.dateFrom && paidDate <= filters.dateTo;
    });

    let deviceRevenue = 0;
    let foodRevenue = 0;
    let bookingAccessoryRevenue = 0;

    paidBookings.forEach((b: any) => {
      const split = revenueSplit(moneyOf(b));
      deviceRevenue += split.deviceCollected;
      foodRevenue += split.foodCollected;
      bookingAccessoryRevenue += split.accessoriesCollected;
    });

    const { data: eventPaymentRows, error: eventPaymentError } = await supabaseAdmin
      .from('event_registration_payments')
      .select('amount, entry_type, paid_at')
      .gte('paid_at', new Date(`${filters.dateFrom}T00:00:00+05:30`).toISOString())
      .lte('paid_at', new Date(`${filters.dateTo}T23:59:59.999+05:30`).toISOString());
    if (eventPaymentError) throw eventPaymentError;
    const eventRevenue = (eventPaymentRows || []).reduce((sum: number, payment: any) => {
      const paymentDate = payment.paid_at ? arenaDate(new Date(payment.paid_at)) : '';
      if (paymentDate < filters.dateFrom || paymentDate > filters.dateTo) return sum;
      return sum + Number(payment.amount || 0) * (payment.entry_type === 'refund' ? -1 : 1);
    }, 0);

    const { data: accessorySaleRows, error: accessorySalesError } = await supabaseAdmin
      .from('accessory_sales')
      .select('paid_amount, sale_date')
      .gte('sale_date', filters.dateFrom)
      .lte('sale_date', filters.dateTo);
    if (accessorySalesError) throw accessorySalesError;
    const filteredAccessorySales = accessorySaleRows || [];
    const accessoryRevenue = bookingAccessoryRevenue + filteredAccessorySales.reduce(
      (sum: number, sale: any) => sum + Math.max(0, Number(sale.paid_amount || 0)), 0
    );

    const revenue = deviceRevenue + foodRevenue + eventRevenue + accessoryRevenue;

    // Get expenses with category breakdown
    const { data: expenses, error: expensesError } = await supabaseAdmin
      .from("expenses")
      .select("amount, description, category")
      .gte("date", filters.dateFrom)
      .lte("date", filters.dateTo);

    if (expensesError) throw expensesError;

    const totalExpenses = expenses?.reduce((sum: number, e: any) => sum + Number(e.amount || 0), 0) || 0;
    const opexExpenses = expenses?.filter((e: any) => e.category === 'operational')
      .reduce((sum: number, e: any) => sum + Number(e.amount || 0), 0) || 0;
    const capexExpenses = expenses?.filter((e: any) => e.category === 'capital')
      .reduce((sum: number, e: any) => sum + Number(e.amount || 0), 0) || 0;

    // Calculate profit (Revenue - OpEx only, as CapEx is not deducted from operational profit)
    const operationalProfit = revenue - opexExpenses;
    const netProfit = revenue - totalExpenses; // Including both OpEx and CapEx
    const profitMargin = revenue > 0 ? (netProfit / revenue) * 100 : 0;

    return {
      success: true,
      data: {
        revenue,
        deviceRevenue,
        foodRevenue,
        eventRevenue,
        accessoryRevenue,
        totalExpenses,
        opexExpenses,
        capexExpenses,
        operationalProfit,
        netProfit,
        profit: netProfit, // For backward compatibility
        profitMargin,
        bookingCount: paidBookings.length,
        accessorySaleCount: filteredAccessorySales.length,
        expenseCount: expenses?.length || 0,
      },
    };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}
