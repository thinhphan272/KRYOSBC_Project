package com.smartchain.service;

import com.smartchain.dto.SensorTelemetryDto;
import com.smartchain.entity.StorageProfile;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Mô hình AI Dự báo Hạn sử dụng Thực tế & Chỉ số TTI (Time-Temperature
 * Indicator)
 * dựa trên Phương trình Động học Bậc 1 & Phương trình Arrhenius (Chuẩn ComBase
 * / USDA):
 *
 * k(T) = k_ref * exp( (-E_a / R) * (1 / T_kelvin - 1 / T_ref_kelvin) )
 * Hao hụt tích lũy: D_total = Sum( k(T_i) * delta_t_i ) + GasPenalty +
 * ChillingInjuryPenalty
 */
@Service
public class AiShelfLifePredictionService {

    private static final double GAS_CONSTANT_R = 8.314; // J/(mol*K)
    private static final double DEFAULT_ACTIVATION_ENERGY_EA = 68500.0; // J/mol cho vi sinh thực phẩm tươi sống

    public Map<String, Object> evaluateBatchFreshnessAndTti(
            String batchCode,
            StorageProfile profile,
            List<SensorTelemetryDto> telemetryHistory) {

        double rawNominalHours = (profile != null && profile.getBaseShelfLifeHours() != null)
                ? profile.getBaseShelfLifeHours().doubleValue()
                : ((profile != null && profile.getShelfLifeDays() != null) ? profile.getShelfLifeDays() * 24.0 : 168.0);
        double nominalShelfLifeHours = (Double.isFinite(rawNominalHours) && rawNominalHours > 0.0) ? rawNominalHours : 168.0;

        double rawEa = (profile != null && profile.getArrheniusActivationEnergy() != null
                && Double.isFinite(profile.getArrheniusActivationEnergy()) && profile.getArrheniusActivationEnergy() > 0.0)
                ? profile.getArrheniusActivationEnergy() : DEFAULT_ACTIVATION_ENERGY_EA;
        double activationEnergyEa = rawEa > 1000.0 ? rawEa : rawEa * 1000.0;

        double minTemp = (profile != null && profile.getMinTemp() != null && Double.isFinite(profile.getMinTemp()))
                ? profile.getMinTemp() : 0.0;
        double maxTemp = (profile != null && profile.getMaxTemp() != null && Double.isFinite(profile.getMaxTemp()))
                ? profile.getMaxTemp() : 4.0;
        if (minTemp > maxTemp) {
            double tmp = minTemp;
            minTemp = maxTemp;
            maxTemp = tmp;
        }
        double minHumidity = (profile != null && profile.getMinHumidity() != null && Double.isFinite(profile.getMinHumidity()))
                ? profile.getMinHumidity() : 0.0;
        double maxHumidity = (profile != null && profile.getMaxHumidity() != null && Double.isFinite(profile.getMaxHumidity()))
                ? profile.getMaxHumidity() : 100.0;
        if (minHumidity > maxHumidity) {
            double tmpH = minHumidity;
            minHumidity = maxHumidity;
            maxHumidity = tmpH;
        }
        double maxGas = (profile != null && profile.getMaxGas() != null && Double.isFinite(profile.getMaxGas()))
                ? Math.max(0.0, profile.getMaxGas()) : 30.0;
        String categoryCode = (profile != null && profile.getCategoryCode() != null) ? profile.getCategoryCode() : "VEG_FRUIT";

        double tRefKelvin = Math.max(1.0, ((minTemp + maxTemp) / 2.0) + 273.15);
        double tempBand = Math.max(2.0, maxTemp - minTemp);
        double sensEa = (activationEnergyEa / 1000.0) / 60.0;
        double sensShelf = Math.max(0.55, Math.min(1.50, Math.sqrt(168.0 / Math.max(12.0, nominalShelfLifeHours))));

        double cumulativeArrheniusHours = 0.0;
        double weightedAbuseSum = 0.0;
        double maxNormalizedTempExcursion = 0.0;
        int breachSamples = 0;
        int tempBreachCount = 0;
        int chillingInjuryCount = 0;
        int gasBreachCount = 0;
        int humidityBreachCount = 0;
        int validTempSamples = 0;
        double maxObservedTemp = Double.NEGATIVE_INFINITY;
        double minObservedTemp = Double.POSITIVE_INFINITY;
        double maxObservedGas = 0.0;

        boolean hasTelemetry = telemetryHistory != null && !telemetryHistory.isEmpty();
        if (!hasTelemetry || profile == null) {
            Map<String, Object> emptyRes = new LinkedHashMap<>();
            emptyRes.put("batchCode", batchCode);
            emptyRes.put("categoryCode", profile != null ? profile.getCategoryCode() : null);
            emptyRes.put("hasTelemetry", hasTelemetry);
            emptyRes.put("hasProfile", profile != null);
            emptyRes.put("modelName", "Mô hình Động học Tích phân Arrhenius (ComBase TTI Engine)");
            emptyRes.put("activationEnergyJPerMol", profile != null ? activationEnergyEa : null);
            emptyRes.put("nominalShelfLifeHours", profile != null ? nominalShelfLifeHours : null);
            emptyRes.put("acceleratedConsumedHours", null);
            emptyRes.put("remainingShelfLifeHours", null);
            emptyRes.put("ttiFreshnessScore", null);
            emptyRes.put("totalSamplesAnalyzed", hasTelemetry ? telemetryHistory.size() : 0);
            emptyRes.put("breachSamplesCount", 0);
            emptyRes.put("tempBreachCount", 0);
            emptyRes.put("chillingInjuryCount", 0);
            emptyRes.put("gasBreachCount", 0);
            emptyRes.put("humidityBreachCount", 0);
            emptyRes.put("minObservedTempC", null);
            emptyRes.put("maxObservedTempC", null);
            emptyRes.put("maxObservedGasPpm", null);
            emptyRes.put("suggestedDiscountPercent", 0.0);
            emptyRes.put("fefoPriority", profile == null ? "MISSING_PROFILE" : "PENDING_TELEMETRY");
            emptyRes.put("qcRecommendation",
                    profile == null
                            ? "Thiếu cấu hình StorageProfile trong MySQL — Không thể nội suy TTI mặc định"
                            : "Chưa có dữ liệu cảm biến hành trình — Chưa đủ cơ sở tính độ tươi TTI");
            return emptyRes;
        }

        List<SensorTelemetryDto> sorted = new ArrayList<>();
        for (SensorTelemetryDto dto : telemetryHistory) {
            if (dto != null) {
                sorted.add(dto);
            }
        }
        if (sorted.isEmpty()) {
            Map<String, Object> emptyRes = new LinkedHashMap<>();
            emptyRes.put("batchCode", batchCode);
            emptyRes.put("categoryCode", profile.getCategoryCode());
            emptyRes.put("hasTelemetry", false);
            emptyRes.put("hasProfile", true);
            emptyRes.put("modelName", "Mô hình Động học Tích phân Arrhenius (ComBase TTI Engine)");
            emptyRes.put("activationEnergyJPerMol", activationEnergyEa);
            emptyRes.put("nominalShelfLifeHours", nominalShelfLifeHours);
            emptyRes.put("acceleratedConsumedHours", null);
            emptyRes.put("remainingShelfLifeHours", null);
            emptyRes.put("ttiFreshnessScore", null);
            emptyRes.put("totalSamplesAnalyzed", 0);
            emptyRes.put("breachSamplesCount", 0);
            emptyRes.put("tempBreachCount", 0);
            emptyRes.put("chillingInjuryCount", 0);
            emptyRes.put("gasBreachCount", 0);
            emptyRes.put("humidityBreachCount", 0);
            emptyRes.put("minObservedTempC", null);
            emptyRes.put("maxObservedTempC", null);
            emptyRes.put("maxObservedGasPpm", null);
            emptyRes.put("suggestedDiscountPercent", 0.0);
            emptyRes.put("fefoPriority", "PENDING_TELEMETRY");
            emptyRes.put("qcRecommendation", "Chưa có dữ liệu cảm biến hành trình — Chưa đủ cơ sở tính độ tươi TTI");
            return emptyRes;
        }
        sorted.sort(Comparator.comparing(SensorTelemetryDto::getTimestamp,
                Comparator.nullsLast(Comparator.naturalOrder())));

        // Tính khoảng lấy mẫu trung vị hợp lệ (<= 30 phút, > 0 ms) để miễn nhiễm với gói trùng lặp hoặc ngắt kết nối qua đêm
        List<Double> validGapsHours = new ArrayList<>();
        for (int i = 1; i < sorted.size(); i++) {
            Instant curTs = sorted.get(i).getTimestamp();
            Instant prevTs = sorted.get(i - 1).getTimestamp();
            if (curTs != null && prevTs != null) {
                long diffMs = curTs.toEpochMilli() - prevTs.toEpochMilli();
                if (diffMs > 0 && diffMs <= 1_800_000L) {
                    validGapsHours.add(diffMs / 3600_000.0);
                }
            }
        }
        double medianGapHours;
        if (!validGapsHours.isEmpty()) {
            validGapsHours.sort(Double::compareTo);
            medianGapHours = validGapsHours.get(validGapsHours.size() / 2);
        } else {
            medianGapHours = Math.min(15.0 / 3600.0, nominalShelfLifeHours * 0.005);
        }
        medianGapHours = Math.max(2.5 / 3600.0, Math.min(0.5, medianGapHours));

        double[] deltaHours = new double[sorted.size()];
        double totalActiveHours = 0.0;
        for (int idx = 0; idx < sorted.size(); idx++) {
            double dt;
            if (idx == 0) {
                dt = validGapsHours.isEmpty() ? Math.min(15.0 / 3600.0, nominalShelfLifeHours * 0.005) : medianGapHours;
            } else {
                Instant curTs = sorted.get(idx).getTimestamp();
                Instant prevTs = sorted.get(idx - 1).getTimestamp();
                if (curTs != null && prevTs != null) {
                    long diffMs = curTs.toEpochMilli() - prevTs.toEpochMilli();
                    if (diffMs == 0L) {
                        // Trùng mốc thời gian hoàn toàn -> không cộng dồn thêm thời gian thực
                        dt = 0.0;
                    } else if (diffMs > 1_800_000L) {
                        // Khoảng ngắt kết nối dài (> 30 phút) giới hạn mức cộng dồn tối đa
                        dt = Math.min(0.25, medianGapHours * 4.0);
                    } else {
                        dt = Math.max(2.5 / 3600.0, diffMs / 3600_000.0);
                    }
                } else {
                    dt = medianGapHours;
                }
            }
            deltaHours[idx] = dt;
            totalActiveHours += dt;
        }
        if (totalActiveHours <= 1e-9) {
            double fallbackSlice = Math.min(15.0 / 3600.0, nominalShelfLifeHours * 0.005) / sorted.size();
            for (int idx = 0; idx < sorted.size(); idx++) {
                deltaHours[idx] = fallbackSlice;
            }
            totalActiveHours = Math.max(1e-6, fallbackSlice * sorted.size());
        }

        for (int idx = 0; idx < sorted.size(); idx++) {
            SensorTelemetryDto sample = sorted.get(idx);
            double dt = deltaHours[idx];
            double weight = dt / totalActiveHours;

            Double rawTemp = sample.getTemperature();
            boolean hasValidTemp = rawTemp != null && Double.isFinite(rawTemp) && rawTemp > -273.15 && rawTemp < 250.0;
            Double rawHum = sample.getHumidity();
            boolean hasValidHum = rawHum != null && Double.isFinite(rawHum) && rawHum >= 0.0 && rawHum <= 100.0;
            Double rawGas = sample.getGasPpm();
            boolean hasValidGas = rawGas != null && Double.isFinite(rawGas) && rawGas >= 0.0;

            double arrheniusFactor = 1.0;
            boolean sampleBreached = false;
            double chillingPenalty = 1.0;
            double psiTemp = 0.0;

            if (hasValidTemp) {
                double tempC = rawTemp;
                validTempSamples++;
                if (tempC > maxObservedTemp) maxObservedTemp = tempC;
                if (tempC < minObservedTemp) minObservedTemp = tempC;

                double tSampleKelvin = Math.max(1.0, tempC + 273.15);

                // 1. Tốc độ suy giảm động học Arrhenius bậc 1 k(T) = exp((-Ea/R)*(1/T - 1/Tref))
                if ("DELI_HOT".equalsIgnoreCase(categoryCode)) {
                    arrheniusFactor = (tempC < minTemp)
                            ? Math.exp(Math.min(3.5, 0.14 * (minTemp - tempC)))
                            : 1.0;
                } else {
                    double exponent = (-activationEnergyEa / GAS_CONSTANT_R)
                            * ((1.0 / tSampleKelvin) - (1.0 / tRefKelvin));
                    exponent = Math.max(-10.0, Math.min(10.0, exponent));
                    arrheniusFactor = Math.max(0.5, Math.min(25.0, Math.exp(exponent)));
                }

                // 2. Chỉ số phá hủy do vượt ngưỡng nhiệt độ & tổn thương lạnh
                if ("DELI_HOT".equalsIgnoreCase(categoryCode) && tempC < minTemp) {
                    double underDeg = minTemp - tempC;
                    double uT = underDeg / tempBand;
                    psiTemp = 1.0 - Math.exp(-sensEa * sensShelf * (0.35 + 1.20 * uT));
                    tempBreachCount++;
                    sampleBreached = true;
                    if (uT > maxNormalizedTempExcursion) maxNormalizedTempExcursion = uT;
                } else if ("VEG_FRUIT".equalsIgnoreCase(categoryCode) && tempC < minTemp) {
                    double underDeg = minTemp - tempC;
                    double uT = underDeg / tempBand;
                    chillingPenalty = 1.0 + (0.50 * underDeg);
                    psiTemp = 1.0 - Math.exp(-sensEa * sensShelf * (0.28 + 0.65 * uT));
                    chillingInjuryCount++;
                    tempBreachCount++;
                    sampleBreached = true;
                    if (uT > maxNormalizedTempExcursion) maxNormalizedTempExcursion = uT;
                } else if (tempC > maxTemp) {
                    double overDeg = tempC - maxTemp;
                    double uT = overDeg / tempBand;
                    double thawMultiplier = ("DEEP_FROZEN".equalsIgnoreCase(categoryCode) && tempC > 0.0) ? 2.0 : 1.0;
                    psiTemp = 1.0 - Math.exp(-sensEa * sensShelf * thawMultiplier * (0.28 + 0.65 * uT));
                    tempBreachCount++;
                    sampleBreached = true;
                    if (uT > maxNormalizedTempExcursion) maxNormalizedTempExcursion = uT;
                } else if (tempC < minTemp) {
                    double underDeg = minTemp - tempC;
                    double uT = underDeg / tempBand;
                    psiTemp = 1.0 - Math.exp(-sensEa * sensShelf * 0.30 * (0.20 + 0.50 * uT));
                    tempBreachCount++;
                    sampleBreached = true;
                    if (uT * 0.4 > maxNormalizedTempExcursion) maxNormalizedTempExcursion = uT * 0.4;
                }
            }

            // 3. Hệ số suy giảm khí sinh học phân hủy (NH3, TMA, C2H4)
            double gasPenalty = 1.0;
            double psiGas = 0.0;
            if (hasValidGas) {
                double gasPpm = rawGas;
                if (gasPpm > maxObservedGas) maxObservedGas = gasPpm;
                String gType = profile.getGasType() != null ? profile.getGasType() : "NONE";
                if (maxGas > 0 && !"NONE".equalsIgnoreCase(gType) && gasPpm > maxGas) {
                    double excessRatio = (gasPpm - maxGas) / maxGas;
                    gasPenalty = 1.0 + (2.0 * excessRatio);
                    psiGas = 1.0 - Math.exp(-0.90 * (0.35 + excessRatio));
                    gasBreachCount++;
                    sampleBreached = true;
                }
            }

            // 4. Hệ số sai lệch độ ẩm ngoài dải StorageProfile
            double humidityPenalty = 1.0;
            double psiHum = 0.0;
            if (hasValidHum) {
                double humPct = rawHum;
                if (humPct < minHumidity || humPct > maxHumidity) {
                    double deltaHum = humPct < minHumidity ? (minHumidity - humPct) : (humPct - maxHumidity);
                    humidityPenalty = 1.0 + (0.8 * (deltaHum / 100.0));
                    psiHum = 1.0 - Math.exp(-0.14 * (0.25 + (deltaHum / 10.0)));
                    humidityBreachCount++;
                    sampleBreached = true;
                }
            }

            if (sampleBreached) {
                breachSamples++;
            }

            double stepDt = (dt > 0.0) ? dt : 0.0;
            cumulativeArrheniusHours += stepDt * arrheniusFactor * chillingPenalty * gasPenalty * humidityPenalty;
            double psiSample = Math.min(1.0,
                    psiTemp + (psiGas * (1.0 - psiTemp)) + (0.55 * psiHum * (1.0 - psiTemp)));
            double effectiveWeight = (dt > 0.0) ? weight : (1.0 / sorted.size()) * 0.05;
            weightedAbuseSum += effectiveWeight * psiSample;
        }

        double totalSamples = Math.max(1.0, validTempSamples > 0 ? validTempSamples : sorted.size());
        double tempBreachFraction = Math.min(1.0, tempBreachCount / totalSamples);
        double peakShockPenalty = Math.min(0.15, maxNormalizedTempExcursion * 0.08) * Math.sqrt(tempBreachFraction);
        double totalAbuseFraction = Math.max(0.0, Math.min(0.98, weightedAbuseSum + peakShockPenalty));

        double timeSurvival = Math.max(0.0, Math.min(1.0, 1.0 - (cumulativeArrheniusHours / nominalShelfLifeHours)));
        double abuseSurvival = 1.0 - totalAbuseFraction;
        double overallQualityRatio = Math.max(0.0, Math.min(1.0, timeSurvival * abuseSurvival));
        if (!Double.isFinite(overallQualityRatio)) {
            overallQualityRatio = 0.0;
        }

        double totalEffectiveConsumedHours = nominalShelfLifeHours * (1.0 - overallQualityRatio);
        double remainingHours = nominalShelfLifeHours * overallQualityRatio;
        double freshnessScore = Math.max(0.0, Math.min(100.0, overallQualityRatio * 100.0));
        freshnessScore = Math.round(freshnessScore * 10.0) / 10.0;
        remainingHours = Math.round(remainingHours * 10.0) / 10.0;

        String qcRecommendation;
        double suggestedDiscountPercent = computeDiscountFromFreshness(freshnessScore);
        String fefoPriority = computeFefoPriorityFromFreshness(freshnessScore);
        if (freshnessScore >= 80.0 && gasBreachCount == 0 && breachSamples == 0) {
            qcRecommendation = "Đạt chuẩn Chuỗi Lạnh Tối Ưu - Đủ điều kiện xuất bán trực tiếp";
        } else if (freshnessScore >= 65.0) {
            qcRecommendation = breachSamples > 0
                    ? "Đạt chuẩn có điều kiện (Có " + breachSamples
                            + " mẫu dao động vi khí hậu) - Ưu tiên xếp kệ FEFO"
                    : "Đạt chuẩn có điều kiện - Ưu tiên xếp kệ xuất bán sớm (FEFO)";
        } else if (freshnessScore >= 50.0) {
            qcRecommendation = "Suy giảm độ tươi - Đề xuất giảm giá khuyến mãi "
                    + (int) suggestedDiscountPercent + "% tại quầy FEFO";
        } else {
            qcRecommendation = "Từ chối nhập kho / Cấm bán lẻ - Đứt gãy chuỗi lạnh / Vi phạm ngưỡng an toàn thực phẩm (TTI < 50%)";
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("batchCode", batchCode);
        result.put("categoryCode", categoryCode);
        result.put("hasTelemetry", true);
        result.put("modelName", "Mô hình Động học Tích phân Arrhenius (ComBase TTI Engine)");
        result.put("activationEnergyJPerMol", activationEnergyEa);
        result.put("nominalShelfLifeHours", nominalShelfLifeHours);
        result.put("acceleratedConsumedHours", Math.round(totalEffectiveConsumedHours * 10.0) / 10.0);
        result.put("remainingShelfLifeHours", remainingHours);
        result.put("ttiFreshnessScore", freshnessScore);
        result.put("totalSamplesAnalyzed", sorted.size());
        result.put("breachSamplesCount", breachSamples);
        result.put("tempBreachCount", tempBreachCount);
        result.put("chillingInjuryCount", chillingInjuryCount);
        result.put("gasBreachCount", gasBreachCount);
        result.put("humidityBreachCount", humidityBreachCount);
        result.put("minObservedTempC", Double.isFinite(minObservedTemp) ? minObservedTemp : null);
        result.put("maxObservedTempC", Double.isFinite(maxObservedTemp) ? maxObservedTemp : null);
        result.put("maxObservedGasPpm", maxObservedGas);
        result.put("suggestedDiscountPercent", suggestedDiscountPercent);
        result.put("fefoPriority", fefoPriority);
        result.put("qcRecommendation", qcRecommendation);
        return result;
    }

    public static double computeDiscountFromFreshness(double freshnessScore) {
        if (!Double.isFinite(freshnessScore) || freshnessScore < 50.0)
            return 0.0;
        if (freshnessScore >= 80.0)
            return 0.0;
        if (freshnessScore >= 65.0)
            return 10.0;
        return 25.0;
    }

    public static String computeFefoPriorityFromFreshness(double freshnessScore) {
        if (freshnessScore < 50.0)
            return "CRITICAL_REJECT";
        if (freshnessScore < 65.0)
            return "CRITICAL_MARKDOWN";
        if (freshnessScore < 80.0)
            return "HIGH_PRIORITY";
        return "STANDARD_FEFO";
    }
}
