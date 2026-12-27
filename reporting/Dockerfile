# Build context: the reporting folder.  docker build -t qp-reporting reporting
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /app
COPY src/QueueProof.Reporting.csproj src/
RUN dotnet restore src/QueueProof.Reporting.csproj
COPY src/ src/
RUN dotnet publish src/QueueProof.Reporting.csproj -c Release --no-restore -o /out

FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
COPY --from=build /out .
# The image has this unprivileged user. The service needs no root.
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "QueueProof.Reporting.dll"]
