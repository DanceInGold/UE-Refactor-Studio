#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "DemoTurret.generated.h"

class ADemoEnemy;

/** Geschützturm. Hat eigene Lebenspunkte, unabhängig von UHealthComponent. */
UCLASS()
class DEMOPROJECT_API ADemoTurret : public AActor
{
	GENERATED_BODY()

public:
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Turret")
	float Health = 50.f;

	UPROPERTY(EditAnywhere, Category = "Turret")
	TArray<TObjectPtr<ADemoEnemy>> Targets;

	UFUNCTION(BlueprintCallable, Category = "Turret")
	void ApplyDamage(float Amount);

	void FireAtTargets();

protected:
	virtual void BeginPlay() override;
};
