export interface RemovableCheckLineItem {
  item_type?: string | null
  added_by?: string | null
  is_paid?: boolean | null
  quantity?: number | null
  reference_id?: string | null
  description?: string | null
  food_item_id?: string | null
  accessory_item_id?: string | null
}

export interface RemovableCheckFoodItem {
  id?: string | null
  menu_item_id?: string | null
  item_name?: string | null
  quantity?: number | null
}

export interface RemovableCheckAccessoryItem {
  id?: string | null
  accessory_id?: string | null
  item_name?: string | null
  quantity?: number | null
}

export function isRemovableFoodLineItem(lineItem: RemovableCheckLineItem): boolean {
  return lineItem.item_type === 'food' && lineItem.added_by === 'admin' && !lineItem.is_paid
}

function annotateRemovableByType<T extends { id?: string | null; item_name?: string | null; quantity?: number | null }>(
  items: T[] | null | undefined,
  lineItems: RemovableCheckLineItem[] | null | undefined,
  itemType: 'food' | 'accessory',
  getItemReferenceId: (item: T) => string | null | undefined,
  getLineItemRecordId: (lineItem: RemovableCheckLineItem) => string | null | undefined
): Array<T & { removable: boolean; incrementable: boolean }> {
  const removableByRecordId = new Set<string>()
  const removableAvailable = new Map<string, number>()
  const incrementableAvailable = new Map<string, number>()

  for (const lineItem of lineItems || []) {
    if (lineItem.item_type !== itemType || lineItem.is_paid) continue
    const recordId = getLineItemRecordId(lineItem)
    if (recordId && lineItem.added_by === 'admin') {
      removableByRecordId.add(recordId)
    }
    const key = `${lineItem.reference_id ?? lineItem.description}|${lineItem.quantity}`
    incrementableAvailable.set(key, (incrementableAvailable.get(key) || 0) + 1)
    if (lineItem.added_by === 'admin') {
      removableAvailable.set(key, (removableAvailable.get(key) || 0) + 1)
    }
  }

  return (items || []).map((item) => {
    if (item.id && removableByRecordId.has(item.id)) {
      return { ...item, removable: true, incrementable: true }
    }
    const key = `${getItemReferenceId(item) ?? item.item_name}|${item.quantity}`
    const incrementableCount = incrementableAvailable.get(key) || 0
    const removableCount = removableAvailable.get(key) || 0
    const incrementable = incrementableCount > 0
    const removable = removableCount > 0

    if (incrementable) incrementableAvailable.set(key, incrementableCount - 1)
    if (removable) removableAvailable.set(key, removableCount - 1)

    return { ...item, removable, incrementable }
  })
}

export function annotateRemovableFoodItems<T extends RemovableCheckFoodItem>(
  foodItems: T[] | null | undefined,
  lineItems: RemovableCheckLineItem[] | null | undefined
): Array<T & { removable: boolean; incrementable: boolean }> {
  return annotateRemovableByType(
    foodItems,
    lineItems,
    'food',
    (item) => item.menu_item_id,
    (lineItem) => lineItem.food_item_id
  )
}

export function annotateRemovableAccessoryItems<T extends RemovableCheckAccessoryItem>(
  accessoryItems: T[] | null | undefined,
  lineItems: RemovableCheckLineItem[] | null | undefined
): Array<T & { removable: boolean; incrementable: boolean }> {
  return annotateRemovableByType(
    accessoryItems,
    lineItems,
    'accessory',
    (item) => item.accessory_id,
    (lineItem) => lineItem.accessory_item_id
  )
}
