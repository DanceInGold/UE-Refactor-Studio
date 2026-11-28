#pragma once

#include "CoreMinimal.h"
#include "DemoCharacter.h"
#include "Interactable.h"
#include "DemoEnemy.generated.h"

/** Enemy: derives from the player character and is interactable. */
UCLASS()
class DEMOPROJECT_API ADemoEnemy : public ADemoCharacter, public IInteractable
{
	GENERATED_BODY()

public:
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "AI")
	TEnumAsByte<EDemoTeam::Type> Team = EDemoTeam::Monsters;

	UPROPERTY(EditAnywhere, Category = "AI")
	float AggroRadius = 800.f;

	virtual float CalculateDamage(float BaseDamage, bool bCritical) const override;
	virtual void Interact_Implementation(AActor* Caller) override;
	virtual FText GetPrompt_Implementation() const override;

	UFUNCTION(BlueprintCallable, Category = "AI")
	void Taunt();
};
