export interface RemovableCheckLineItem {
  item_type?: string | null
  added_by?: string | null
  is_paid?: boolean | null
  quantity?: number | null
  reference_id?: string | null
  description?: string | null
}

export interface RemovableCheckFoodItem {
  menu_item_id?: string | null
  item_name?: string | null
  quantity?: number | null
}

export function isRemovableFoodLineItem(lineItem: RemovableCheckLineItem): boolean {
  return lineItem.item_type === 'food' && lineItem.added_by === 'admin' && !lineItem.is_paid
}

export function annotateRemovableFoodItems<T extends RemovableCheckFoodItem>(
  foodItems: T[] | null | undefined,
  lineItems: RemovableCheckLineItem[] | null | undefined
): Array<T & { removable: boolean; incrementable: boolean }> {
  const removableAvailable = new Map<string, number>()
  const incrementableAvailable = new Map<string, number>()

  for (const lineItem of lineItems || []) {
    if (lineItem.item_type !== 'food' || lineItem.is_paid) continue
    const key = `${lineItem.reference_id ?? lineItem.description}|${lineItem.quantity}`
    incrementableAvailable.set(key, (incrementableAvailable.get(key) || 0) + 1)
    if (isRemovableFoodLineItem(lineItem)) {
      removableAvailable.set(key, (removableAvailable.get(key) || 0) + 1)
    }
  }

  return (foodItems || []).map((item) => {
    const key = `${item.menu_item_id ?? item.item_name}|${item.quantity}`
    const incrementableCount = incrementableAvailable.get(key) || 0
    const removableCount = removableAvailable.get(key) || 0
    const incrementable = incrementableCount > 0
    const removable = removableCount > 0

    if (incrementable) incrementableAvailable.set(key, incrementableCount - 1)
    if (removable) removableAvailable.set(key, removableCount - 1)

    return { ...item, removable, incrementable }
  })
}
