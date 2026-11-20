# ---- build ----
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY src/Nuam.Api/Nuam.Api.csproj src/Nuam.Api/
RUN dotnet restore src/Nuam.Api/Nuam.Api.csproj
COPY src/ src/
RUN dotnet publish src/Nuam.Api/Nuam.Api.csproj -c Release -o /app/publish --no-restore /p:UseAppHost=false

# ---- runtime (usuario no root) ----
FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
RUN groupadd --system --gid 10001 nuam && useradd --system --uid 10001 --gid nuam --no-create-home nuam
COPY --from=build /app/publish .
USER nuam
ENV ASPNETCORE_URLS=http://+:8080 DOTNET_EnableDiagnostics=0 DOTNET_gcServer=0
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=5 CMD ["dotnet", "Nuam.Api.dll", "--healthcheck"]
ENTRYPOINT ["dotnet", "Nuam.Api.dll"]
