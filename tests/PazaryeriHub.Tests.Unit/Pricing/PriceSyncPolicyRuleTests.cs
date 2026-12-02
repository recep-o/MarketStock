using PazaryeriHub.Application.Channels;
using PazaryeriHub.Application.Pricing;
using PazaryeriHub.Domain.Pricing;

namespace PazaryeriHub.Tests.Unit.Pricing;

/// <summary>ADR-072: kural fiyatı gönderimi kapalıyken SKU fiyatından hesaplanan fiyat yalnızca karşılaştırma içindir.</summary>
public sealed class PriceSyncPolicyRuleTests
{
    private static PriceTarget Rule(decimal sale) => PriceAllocator.Compute(null, sale, null, PriceRule.Default);
    private static PriceTarget Override(decimal sale) => PriceAllocator.Compute(null, 100m, sale, PriceRule.Default);

    [Fact]
    public void Kural_fiyati_kapaliyken_kural_fiyati_gonderilmez_onaya_da_dusmez()
    {
        var d = PriceSyncPolicy.Decide(Rule(150m), null, null, 30m, CapabilityStates.Open, null, null, rulePriceSendable: false);
        d.Action.Should().Be(PriceSyncAction.ReferenceOnly);

        PriceSyncPolicy.Decide(Rule(150m), 100m, 100m, 30m, CapabilityStates.Trial, null, null, rulePriceSendable: false)
            .Action.Should().Be(PriceSyncAction.ReferenceOnly, "onaylı kanalda da onay kaydı açılmaz");
    }

    [Fact]
    public void Kural_fiyati_kapaliyken_elle_fiyat_eskisi_gibi_gider()
    {
        PriceSyncPolicy.Decide(Override(139.90m), null, null, 30m, CapabilityStates.Open, null, null, rulePriceSendable: false)
            .Action.Should().Be(PriceSyncAction.Send);
        PriceSyncPolicy.Decide(Override(139.90m), 139.90m, 139.90m, 30m, CapabilityStates.Open, null, null, rulePriceSendable: false)
            .Action.Should().Be(PriceSyncAction.NoChange);
    }

    [Fact]
    public void Kural_fiyati_aciksa_davranis_degismez()
    {
        PriceSyncPolicy.Decide(Rule(150m), null, null, 30m, CapabilityStates.Open, null, null)
            .Action.Should().Be(PriceSyncAction.Send);
    }
}
