#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "DemoTypes.h"
#include "HealthComponent.generated.h"

/** Verwaltet Lebenspunkte, Regeneration und Tod eines Actors. */
UCLASS(ClassGroup = (Demo), meta = (BlueprintSpawnableComponent))
class DEMOPROJECT_API UHealthComponent : public UActorComponent
{
	GENERATED_BODY()

public:
	UHealthComponent();

	/** Aktuelle Lebenspunkte. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, ReplicatedUsing = OnRep_Health, Category = "Health")
	float Health = 100.f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Health", meta = (ClampMin = "1.0"))
	float MaxHealth = 100.f;

	UPROPERTY(EditAnywhere, Category = "Health")
	bool bCanRegenerate = true;

	UPROPERTY(EditAnywhere, Category = "Health", meta = (EditCondition = "bCanRegenerate"))
	float RegenPerSecond = 2.f;

	UPROPERTY(BlueprintAssignable, Category = "Health")
	FOnHealthChanged OnHealthChanged;

	UFUNCTION(BlueprintCallable, Category = "Health")
	void ApplyDamage(const FDamageInfo& Info);

	UFUNCTION(BlueprintPure, Category = "Health")
	float GetHealthPercent() const;

	UFUNCTION(BlueprintPure, Category = "Health")
	bool IsDead() const { return Health <= 0.f; }

	UFUNCTION(BlueprintNativeEvent, Category = "Health")
	void HandleDeath(AActor* Killer);

	UFUNCTION(Server, Reliable, WithValidation)
	void ServerHeal(float Amount);

	virtual void GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const override;
	virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction) override;

protected:
	UFUNCTION()
	void OnRep_Health(float OldHealth);

private:
	void Regenerate(float DeltaTime);

	float TimeSinceDamage = 0.f;
};
