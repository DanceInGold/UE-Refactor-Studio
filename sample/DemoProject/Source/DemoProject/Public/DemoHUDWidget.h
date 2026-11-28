#pragma once

#include "CoreMinimal.h"
#include "Blueprint/UserWidget.h"
#include "DemoHUDWidget.generated.h"

class UProgressBar;
class UTextBlock;
class ADemoCharacter;

UCLASS()
class DEMOPROJECT_API UDemoHUDWidget : public UUserWidget
{
	GENERATED_BODY()

public:
	/** Must have the same name in the Widget Blueprint. */
	UPROPERTY(meta = (BindWidget))
	TObjectPtr<UProgressBar> HealthBar;

	UPROPERTY(meta = (BindWidgetOptional))
	TObjectPtr<UTextBlock> StateLabel;

	UFUNCTION(BlueprintCallable, Category = "HUD")
	void Refresh(ADemoCharacter* Character);
};
