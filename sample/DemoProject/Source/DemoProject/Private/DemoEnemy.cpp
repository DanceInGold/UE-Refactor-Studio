#include "DemoEnemy.h"
#include "HealthComponent.h"

float ADemoEnemy::CalculateDamage(float BaseDamage, bool bCritical) const
{
	// Enemies deal less damage than the player
	return Super::CalculateDamage(BaseDamage, bCritical) * 0.5f + AttackDamage * 0.1f;
}

void ADemoEnemy::Interact_Implementation(AActor* Caller)
{
	if (ADemoCharacter* Player = Cast<ADemoCharacter>(Caller))
	{
		Player->Attack(this);
		const float Dealt = Player->CalculateDamage(Player->AttackDamage, false);
		UE_LOG(LogDemo, Log, TEXT("Damage dealt: %f"), Dealt);
	}
}

FText ADemoEnemy::GetPrompt_Implementation() const
{
	return FText::FromString(TEXT("Attack this enemy"));
}

void ADemoEnemy::Taunt()
{
	if (Team == EDemoTeam::Monsters)
	{
		SetState(EDemoState::Fighting);
	}
}
