#include "HealthComponent.h"
#include "DemoTypes.h"
#include "Net/UnrealNetwork.h"

DEFINE_LOG_CATEGORY(LogDemo);

namespace DemoMath
{
	float ApplyArmor(float RawDamage, float Armor)
	{
		return RawDamage * (1.f - FMath::Min(Armor, MaxArmor) / 200.f);
	}
}

UHealthComponent::UHealthComponent()
{
	PrimaryComponentTick.bCanEverTick = true;
	Health = MaxHealth;
}

void UHealthComponent::GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const
{
	Super::GetLifetimeReplicatedProps(OutLifetimeProps);
	DOREPLIFETIME(UHealthComponent, Health);
}

void UHealthComponent::ApplyDamage(const FDamageInfo& Info)
{
	if (IsDead())
	{
		return;
	}
	const float OldHealth = Health;
	// Health darf nie unter 0 fallen
	Health = FMath::Clamp(Health - Info.Amount, 0.f, MaxHealth);
	TimeSinceDamage = 0.f;
	OnHealthChanged.Broadcast(Health, Health - OldHealth);
	UE_LOG(LogDemo, Log, TEXT("Health ist jetzt %f"), Health);
	if (Health <= 0.f)
	{
		HandleDeath(Info.Instigator);
	}
}

float UHealthComponent::GetHealthPercent() const
{
	return MaxHealth > 0.f ? Health / MaxHealth : 0.f;
}

void UHealthComponent::HandleDeath_Implementation(AActor* Killer)
{
	UE_LOG(LogDemo, Warning, TEXT("%s wurde besiegt"), *GetNameSafe(GetOwner()));
}

void UHealthComponent::ServerHeal_Implementation(float Amount)
{
	Health = FMath::Min(Health + Amount, MaxHealth);
}

bool UHealthComponent::ServerHeal_Validate(float Amount)
{
	return Amount >= 0.f;
}

void UHealthComponent::OnRep_Health(float OldHealth)
{
	OnHealthChanged.Broadcast(Health, Health - OldHealth);
}

void UHealthComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction)
{
	Super::TickComponent(DeltaTime, TickType, ThisTickFunction);
	Regenerate(DeltaTime);
}

void UHealthComponent::Regenerate(float DeltaTime)
{
	TimeSinceDamage += DeltaTime;
	if (bCanRegenerate && TimeSinceDamage > 3.f && !IsDead())
	{
		Health = FMath::Min(Health + RegenPerSecond * DeltaTime, MaxHealth);
	}
}
