#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "DemoTypes.h"
#include "DemoCharacter.generated.h"

class UHealthComponent;
class UInputComponent;
class ADemoEnemy;

/** Spielbarer Charakter mit Lebenspunkten und Nahkampfangriff. */
UCLASS(Blueprintable)
class DEMOPROJECT_API ADemoCharacter : public ACharacter
{
	GENERATED_BODY()

public:
	ADemoCharacter();

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Components")
	TObjectPtr<UHealthComponent> HealthComp;

	/** Grundschaden eines Angriffs. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Combat")
	float AttackDamage = 25.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Combat")
	float AttackRange = 200.f;

	UPROPERTY(BlueprintReadOnly, Category = "State")
	EDemoState State = EDemoState::Idle;

	UPROPERTY(EditAnywhere, Category = "Combat")
	TSubclassOf<ADemoEnemy> FavoriteEnemyClass;

	UFUNCTION(BlueprintCallable, Category = "Combat")
	void Attack(ADemoEnemy* Target);

	UFUNCTION(BlueprintCallable, Category = "Combat")
	virtual float CalculateDamage(float BaseDamage, bool bCritical) const;

	UFUNCTION(BlueprintImplementableEvent, Category = "Combat")
	void OnAttackLanded(ADemoEnemy* Target, float Damage);

	UFUNCTION(BlueprintCallable, Category = "Interaction")
	void TryInteract();

	UFUNCTION(Exec)
	void DebugKill();

	void SetState(EDemoState NewState);

	FOnDemoStateChanged OnStateChanged;

protected:
	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;
	virtual void SetupPlayerInputComponent(UInputComponent* PlayerInputComponent) override;

	UFUNCTION()
	void HandleHealthChanged(float NewHealth, float Delta);

private:
	void MoveForward(float Value);

	FTimerHandle AttackTimer;
	int32 ComboCount = 0;
};
