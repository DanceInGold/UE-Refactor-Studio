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
	/** Muss im Widget-Blueprint genauso heißen. */
	UPROPERTY(meta = (BindWidget))
	TObjectPtr<UProgressBar> HealthBar;

	UPROPERTY(meta = (BindWidgetOptional))
	TObjectPtr<UTextBlock> StateLabel;

	UFUNCTION(BlueprintCallable, Category = "HUD")
	void Refresh(ADemoCharacter* Character);
};
