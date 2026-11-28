#include "DemoGameMode.h"
#include "DemoCharacter.h"
#include "DemoEnemy.h"
#include "DemoTurret.h"
#include "HealthComponent.h"
#include "EngineUtils.h"

static int32 CountLivingEnemies(UWorld* World)
{
	int32 Living = 0;
	for (TActorIterator<ADemoEnemy> It(World); It; ++It)
	{
		if (!It->HealthComp->IsDead())
		{
			++Living;
		}
	}
	return Living;
}

ADemoGameMode::ADemoGameMode()
{
	DefaultPawnClass = ADemoCharacter::StaticClass();
}

void ADemoGameMode::CheckWinCondition()
{
	const int32 Living = CountLivingEnemies(GetWorld());
	if (Living == 0)
	{
		bGameWon = true;
	}

	const FName DamageProp = GET_MEMBER_NAME_CHECKED(ADemoCharacter, AttackDamage);
	UE_LOG(LogDemo, Log, TEXT("Eigenschaft: %s"), *DamageProp.ToString());

	// Reflection per Name: wird beim Umbenennen leicht vergessen
	if (UFunction* Fn = ADemoEnemy::StaticClass()->FindFunctionByName(TEXT("Taunt")))
	{
		UE_LOG(LogDemo, Log, TEXT("Gefunden: %s"), *Fn->GetName());
	}

	auto DamageAll = [this](float Amount)
	{
		for (TActorIterator<ADemoTurret> It(GetWorld()); It; ++It)
		{
			It->ApplyDamage(Amount);
		}
	};
	DamageAll(1.f);

#if WITH_EDITOR
	GetUnknownThing()->Health = 0.f;
#else
	UE_LOG(LogDemo, Log, TEXT("Kein Editor"));
#endif
}
