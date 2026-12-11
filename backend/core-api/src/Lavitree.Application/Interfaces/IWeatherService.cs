using System;
using System.Threading;
using System.Threading.Tasks;
using Lavitree.Application.DTOs;

namespace Lavitree.Application.Interfaces;

public interface IWeatherService
{
    Task<WeatherForecastDto> GetWeatherForecastAsync(string location, int forecastHours = 12, CancellationToken cancellationToken = default);

    /// <summary>
    /// TASK-49: dự báo từng khung 3 giờ (tối đa 5 ngày, giờ Việt Nam) cho bộ lập lịch.
    /// Không lấy được dự báo thật và môi trường không cho giả lập thì ném <see cref="WeatherUnavailableException"/>.
    /// </summary>
    Task<WeatherSlotsDto> GetForecastSlotsAsync(string location, CancellationToken cancellationToken = default);
}

/// <summary>Không lấy được dự báo thật và môi trường hiện tại không cho phép giả lập.</summary>
public class WeatherUnavailableException : Exception
{
    public WeatherUnavailableException() : base("Weather forecast is unavailable.") { }
}
