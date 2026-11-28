#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "DemoGameMode.generated.h"

UCLASS()
class DEMOPROJECT_API ADemoGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	ADemoGameMode();

	UFUNCTION(BlueprintCallable, Category = "Game")
	void CheckWinCondition();

	UPROPERTY(BlueprintReadOnly, Category = "Game")
	bool bGameWon = false;
};
