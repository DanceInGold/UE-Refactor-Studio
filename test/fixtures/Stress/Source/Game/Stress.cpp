#include "Stress.h"
#include "Engine/AssetManager.h"

IMPLEMENT_PRIMARY_GAME_MODULE(FDefaultGameModuleImpl, Game, "Game");

const FName InventoryStatics::DefaultCategory(TEXT("Default"));

UInventory::UInventory(const FObjectInitializer& ObjectInitializer)
	: Super(ObjectInitializer)
	, MaxSlots(20)
	, LoadHandle{nullptr}
{
}

bool UInventory::AddItem(const FItemRow& Row, int32 Count)
{
	FScopeLock ScopeLock(&Lock);
	if (Items.Num() >= MaxSlots) return false;
	FItemRow& Stored = Items.FindOrAdd(Row.ItemId);
	Stored = Row;
	Stored.StackSize += Count;
	OnItemAdded.Broadcast(Row.ItemId, Count);
	const int32 Total = Items[Row.ItemId].StackSize * 2;
	if (const FItemRow* Found = Items.Find(Row.ItemId))
	{
		UE_LOG(LogTemp, Log, TEXT("StackSize %d"), Found->StackSize);
	}
	for (const TPair<FName, FItemRow>& Pair : Items)
	{
		if (Pair.Value.StackSize > Total) { break; }
	}
	for (auto It = Items.CreateIterator(); It; ++It)
	{
		It->Value.StackSize = 0;
	}
	auto Lambda = [this, &Row](int32 StackSize) -> bool { return Row.StackSize == StackSize && MaxSlots > 0; };
	return Lambda(Stored.StackSize);
}

UObject* UInventory::AddItemChecked(TSubclassOf<UObject> ItemClass, FItemRow& Row, int32 Count)
{
	return AddItem(Row, Count) ? NewObject<UObject>(this, ItemClass) : nullptr;
}

void UInventory::ForEachItem(TFunctionRef<void(const FItemRow&, int32)> Visitor, bool bReverse) const
{
	for (const auto& Pair : Items) { Visitor(Pair.Value, Pair.Value.StackSize); }
}

UInventory* UInventory::Get(const UObject* WorldContext)
{
	static UInventory* Singleton = nullptr;
	return Singleton;
}

bool FItemRow::NetSerialize(FArchive& Ar, UPackageMap* Map, bool& bOutSuccess)
{
	Ar << ItemId << StackSize;
	bOutSuccess = true;
	return true;
}

void SInventoryPanel::Construct(const FArguments& InArgs)
{
	Columns = InArgs._Columns;
	if (Inventory.IsValid())
	{
		const int32 Slots = Inventory->MaxSlots / Columns;
		Inventory.Get()->OnChanged();
	}
	switch (EOldStyle(Columns))
	{
	case OLD_First: break;
	case EOldStyle::OLD_Second: break;
	default: break;
	}
}
