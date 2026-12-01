-- Food ordered before Shared Play was enabled belongs to the booking customer.
-- Attach existing unassigned order lines to that customer's participant so
-- individual amount breakdowns and checkouts include the food correctly.
UPDATE public.booking_food_items AS food
SET participant_id = participant.id
FROM public.bookings AS booking
JOIN public.shared_play_participants AS participant
  ON participant.booking_id = booking.id
 AND lower(btrim(participant.name)) = lower(btrim(booking.customer_name))
WHERE food.booking_id = booking.id
  AND booking.shared_play_enabled = true
  AND food.participant_id IS NULL;
