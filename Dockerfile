FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY DriveSpec.csproj .
RUN dotnet restore
COPY Program.cs .
RUN dotnet publish --no-restore -c Release -o /out

FROM mcr.microsoft.com/dotnet/aspnet:10.0
USER root
RUN apt-get update && apt-get install -y --no-install-recommends libsqlite3-0 && rm -rf /var/lib/apt/lists/* && mkdir /data && chown app /data
WORKDIR /app
COPY --from=build /out .
COPY index.html sample.csv .
USER app
ENV DRIVE_DB=/data/drivespec.db
ENTRYPOINT ["dotnet","DriveSpec.dll"]
