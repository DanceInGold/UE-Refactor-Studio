// Copyright
#pragma once

#include "CoreMinimal.h"
#include "Engine/DataTable.h"
#include "Widgets/SCompoundWidget.h"
#include "Stress.generated.h"

class UTexture2D;
struct FStreamableHandle;

UENUM()
enum EOldStyle
{
	OLD_First,
	OLD_Second = 5,
	OLD_MAX UMETA(Hidden)
};

USTRUCT(BlueprintType)
struct FItemRow : public FTableRowBase
{
	GENERATED_USTRUCT_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category=Item)
	FName ItemId;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category=Item, meta=(ClampMin=0))
	int32 StackSize = 1;

	UPROPERTY(EditAnywhere, Category=Item)
	TSoftObjectPtr<UTexture2D> Icon;

#if WITH_EDITORONLY_DATA
	UPROPERTY(EditAnywhere, Category=Item)
	FString EditorNote;
#endif

	uint8 bStackable : 1;
	uint8 bUnique : 1;

	FORCEINLINE bool operator==(const FItemRow& Other) const { return ItemId == Other.ItemId; }
	friend uint32 GetTypeHash(const FItemRow& Row) { return GetTypeHash(Row.ItemId); }
	bool NetSerialize(FArchive& Ar, class UPackageMap* Map, bool& bOutSuccess);
};

template<>
struct TStructOpsTypeTraits<FItemRow> : public TStructOpsTypeTraitsBase2<FItemRow>
{
	enum { WithNetSerializer = true };
};

DECLARE_DELEGATE_RetVal_OneParam(bool, FCanUseItem, const FItemRow&);

UCLASS(Abstract, config=Game, meta=(DisplayName="Inventory"))
class GAME_API UInventory : public UObject
{
	GENERATED_UCLASS_BODY()

	DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FOnItemAdded, FName, ItemId, int32, Count);

public:
	UE_DEPRECATED(5.1, "Use AddItemChecked instead")
	bool AddItem(const FItemRow& Row, int32 Count = 1);

	UFUNCTION(BlueprintCallable, Category="Inventory", meta=(DisplayName="Add Item (checked)", DeterminesOutputType="ItemClass"))
	UObject* AddItemChecked(TSubclassOf<UObject> ItemClass, UPARAM(ref) FItemRow& Row, int32 Count = 1);

	virtual void OnChanged() PURE_VIRTUAL(UInventory::OnChanged, );
	virtual int32 CountOf(FName ItemId) const PURE_VIRTUAL(UInventory::CountOf, return 0;);

	void ForEachItem(TFunctionRef<void(const FItemRow&, int32)> Visitor, bool bReverse = false) const;
	void SortItems(TFunction<bool(const FItemRow&, const FItemRow&)> Predicate = [](const FItemRow& A, const FItemRow& B) { return A.StackSize < B.StackSize; });

	template<typename T>
	T* FindHandler() const
	{
		for (UObject* Handler : Handlers)
		{
			if (T* Typed = Cast<T>(Handler)) { return Typed; }
		}
		return nullptr;
	}

	UPROPERTY(BlueprintAssignable)
	FOnItemAdded OnItemAdded;

	UPROPERTY(Config, EditAnywhere, Category="Inventory")
	int32 MaxSlots;

	static UInventory* Get(const UObject* WorldContext);
	static const int32 InvalidSlot = -1;

protected:
	UPROPERTY(Transient)
	TArray<TObjectPtr<UObject>> Handlers;

	UPROPERTY()
	TMap<FName, FItemRow> Items;

	TSharedPtr<FStreamableHandle> LoadHandle;
	FCanUseItem CanUseItem;
	mutable FCriticalSection Lock;
};

class SInventoryPanel : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SInventoryPanel) : _Columns(4) {}
		SLATE_ARGUMENT(int32, Columns)
		SLATE_EVENT(FSimpleDelegate, OnClosed)
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs);
	virtual int32 OnPaint(const FPaintArgs& Args, const FGeometry& AllottedGeometry, const FSlateRect& MyCullingRect, FSlateWindowElementList& OutDrawElements, int32 LayerId, const FWidgetStyle& InWidgetStyle, bool bParentEnabled) const override;

private:
	TWeakObjectPtr<UInventory> Inventory;
	int32 Columns = 4;
};

namespace InventoryStatics
{
	extern GAME_API const FName DefaultCategory;
	inline bool IsValidSlot(int32 Slot) { return Slot != UInventory::InvalidSlot; }
}
