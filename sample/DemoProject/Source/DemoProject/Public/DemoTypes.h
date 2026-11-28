#pragma once

#include "CoreMinimal.h"
#include "DemoTypes.generated.h"

DECLARE_LOG_CATEGORY_EXTERN(LogDemo, Log, All);

#define DEMO_MAX_COMBO 3

/** Zustand eines Charakters. */
UENUM(BlueprintType)
enum class EDemoState : uint8
{
	Idle UMETA(DisplayName = "Wartet"),
	Fighting,
	Stunned,
	Dead
};

UENUM()
namespace EDemoTeam
{
	enum Type
	{
		Players,
		Monsters,
		Neutral
	};
}

/** Beschreibt einen einzelnen Treffer. */
USTRUCT(BlueprintType)
struct DEMOPROJECT_API FDamageInfo
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Damage")
	float Amount = 0.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Damage")
	bool bIsCritical = false;

	UPROPERTY()
	TObjectPtr<AActor> Instigator = nullptr;

	float GetScaledAmount(float Scale) const { return Amount * Scale; }
};

DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FOnHealthChanged, float, NewHealth, float, Delta);
DECLARE_MULTICAST_DELEGATE_OneParam(FOnDemoStateChanged, EDemoState);

namespace DemoMath
{
	float ApplyArmor(float RawDamage, float Armor);
	const float MaxArmor = 100.f;
}
