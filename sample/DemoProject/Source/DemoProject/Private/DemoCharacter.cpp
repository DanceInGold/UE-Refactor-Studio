#include "DemoCharacter.h"
#include "DemoEnemy.h"
#include "HealthComponent.h"
#include "Interactable.h"
#include "Components/InputComponent.h"
#include "Kismet/GameplayStatics.h"

ADemoCharacter::ADemoCharacter()
{
	PrimaryActorTick.bCanEverTick = true;
	HealthComp = CreateDefaultSubobject<UHealthComponent>(TEXT("HealthComp"));
}

void ADemoCharacter::BeginPlay()
{
	Super::BeginPlay();
	HealthComp->OnHealthChanged.AddDynamic(this, &ADemoCharacter::HandleHealthChanged);
	SetState(EDemoState::Idle);
}

void ADemoCharacter::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (HealthComp->IsDead() && State != EDemoState::Dead)
	{
		SetState(EDemoState::Dead);
	}
}

void ADemoCharacter::SetupPlayerInputComponent(UInputComponent* PlayerInputComponent)
{
	Super::SetupPlayerInputComponent(PlayerInputComponent);
	PlayerInputComponent->BindAxis("MoveForward", this, &ADemoCharacter::MoveForward);
	PlayerInputComponent->BindAction("Interact", IE_Pressed, this, &ADemoCharacter::TryInteract);
}

void ADemoCharacter::Attack(ADemoEnemy* Target)
{
	if (!Target || State == EDemoState::Dead)
	{
		return;
	}
	const bool bCritical = (++ComboCount % DEMO_MAX_COMBO) == 0;
	const float Damage = CalculateDamage(AttackDamage, bCritical);

	FDamageInfo Info;
	Info.Amount = Damage;
	Info.bIsCritical = bCritical;
	Info.Instigator = this;

	// Der Gegner hat eine eigene HealthComp
	Target->HealthComp->ApplyDamage(Info);
	OnAttackLanded(Target, Damage);
	SetState(EDemoState::Fighting);

	FTimerDelegate KillLater;
	KillLater.BindUFunction(this, FName("DebugKill"));
	GetWorldTimerManager().SetTimer(AttackTimer, KillLater, 60.f, false);
}

float ADemoCharacter::CalculateDamage(float BaseDamage, bool bCritical) const
{
	const float Reduced = DemoMath::ApplyArmor(BaseDamage, 10.f);
	return bCritical ? Reduced * 2.f : Reduced;
}

void ADemoCharacter::TryInteract()
{
	TArray<AActor*> Found;
	UGameplayStatics::GetAllActorsWithInterface(this, UInteractable::StaticClass(), Found);
	for (AActor* Actor : Found)
	{
		if (FVector::Dist(Actor->GetActorLocation(), GetActorLocation()) < AttackRange)
		{
			IInteractable::Execute_Interact(Actor, this);
		}
	}
}

void ADemoCharacter::DebugKill()
{
	FDamageInfo Info;
	Info.Amount = HealthComp->MaxHealth;
	HealthComp->ApplyDamage(Info);
}

void ADemoCharacter::SetState(EDemoState NewState)
{
	if (State == NewState)
	{
		return;
	}
	State = NewState;
	OnStateChanged.Broadcast(State);
	switch (State)
	{
	case EDemoState::Dead:
		DisableInput(nullptr);
		break;
	default:
		break;
	}
}

void ADemoCharacter::HandleHealthChanged(float NewHealth, float Delta)
{
	if (NewHealth <= 0.f)
	{
		SetState(EDemoState::Dead);
	}
}

void ADemoCharacter::MoveForward(float Value)
{
	AddMovementInput(GetActorForwardVector(), Value);
}
