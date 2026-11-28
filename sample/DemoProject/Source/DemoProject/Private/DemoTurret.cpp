#include "DemoTurret.h"
#include "DemoEnemy.h"
#include "HealthComponent.h"

void ADemoTurret::BeginPlay()
{
	Super::BeginPlay();
	Health = 50.f;
}

void ADemoTurret::ApplyDamage(float Amount)
{
	Health -= Amount;
	if (Health <= 0.f)
	{
		Destroy();
	}
}

void ADemoTurret::FireAtTargets()
{
	for (ADemoEnemy* Enemy : Targets)
	{
		FDamageInfo Info;
		Info.Amount = 5.f;
		Enemy->HealthComp->ApplyDamage(Info);
		if (Enemy->HealthComp->Health < 10.f)
		{
			Enemy->Taunt();
		}
	}
	for (auto& Other : Targets)
	{
		Other->HealthComp->ServerHeal(1.f);
	}
	if (Targets.Num() > 0)
	{
		auto* First = Targets[0].Get();
		First->AttackRange = 0.f;
		const float Remaining = Targets.Last()->HealthComp->GetHealthPercent();
		UE_LOG(LogDemo, Verbose, TEXT("Remaining: %f"), Remaining);
	}
}
