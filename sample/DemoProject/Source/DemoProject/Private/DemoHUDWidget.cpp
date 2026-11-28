#include "DemoHUDWidget.h"
#include "DemoCharacter.h"
#include "HealthComponent.h"
#include "Components/ProgressBar.h"
#include "Components/TextBlock.h"

void UDemoHUDWidget::Refresh(ADemoCharacter* Character)
{
	if (!Character)
	{
		return;
	}
	HealthBar->SetPercent(Character->HealthComp->GetHealthPercent());
	if (StateLabel)
	{
		const bool bDead = Character->State == EDemoState::Dead;
		StateLabel->SetText(FText::FromString(bDead ? TEXT("Besiegt") : TEXT("Am Leben")));
	}
}
