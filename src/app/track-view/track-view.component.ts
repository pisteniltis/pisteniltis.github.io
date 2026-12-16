import { AfterViewInit, Component, Inject, NgZone, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { GoogleMap } from '@angular/google-maps';
import { MatSelectChange } from '@angular/material/select';
import { MatSlider } from '@angular/material/slider';
import { ActivatedRoute, Router } from '@angular/router';
import { YouTubePlayer } from '@angular/youtube-player';
import { interval } from 'rxjs';
import { Track, TrackService, Navigation, Link, Coords } from '../track.service';
import { BreakpointObserver } from '@angular/cdk/layout';
import { DOCUMENT } from '@angular/common';
import { environment } from 'src/environments/environment';

export const WEIGHT_SELECTED = 3;
export const WEIGHT_CURRENT = 2;
export const WEIGHT = 1;

export enum VideoMode {
  _360 = "360",
  front = "front",
  back = "back",
  pip = "pip"
}

export interface LinkItem {
  nr: number | string;
  route: any[];
  image: string;
  position: string;
  title: string;
  subtitle?: string;
  disabled?: boolean;
}

@Component({
  selector: 'track-view',
  templateUrl: './track-view.component.html',
  styleUrls: ['./track-view.component.scss']
})

export class TrackViewComponent implements AfterViewInit, OnInit, OnDestroy  {

  @ViewChild("youtubePlayer") youtubePlayer!: YouTubePlayer;
  @ViewChild("youtubePlayer2") youtubePlayer2!: YouTubePlayer;
  @ViewChild(GoogleMap) googleMap!: GoogleMap;
  @ViewChild("componentContainer") componentContainer: any;
  @ViewChild("youtubeContainer") youtubeContainer: any;
  @ViewChild("mapContainer") mapContainer: any;
  @ViewChild("eleSlider") eleSlider!: MatSlider;

  // YouTube Controls
  @ViewChild("volumeSlider") volumeSlider?: MatSlider;
  @ViewChild("positionSlider") positionSlider!: MatSlider;

  public Math = Math;

  mapOptions: google.maps.MapOptions = {
    backgroundColor: 'white',
    zoomControl: true,
    mapTypeControl: false,
    scrollwheel: true,
    disableDoubleClickZoom: true,
    fullscreenControl: false,
    streetViewControl: false,
    draggableCursor: "default",
    styles: [
      {
         "featureType": "all", // alles aus, nur Gewünschtes an; nur so möglich Pisten von Google nicht anzuzeigen
         "stylers": [{ "visibility": "off" }]
      },
      {
          "featureType": "administrative", // Grenzen mit Text z.B. Steiermark/Kärnten
          "stylers": [{ "visibility": "on" }]
        },{
          "featureType": "landscape", // Wälder in grün
          "stylers": [{ "visibility": "on" }]
        },{
          "featureType": "road", // Strassen ja aber ohne Bezeichnung ("95" etc. würde sonst wie Pistennummer aussehen)
          "elementType": "geometry",
          "stylers": [{ "visibility": "on" }]
        },{
          "featureType": "transit", // Eisenbahn, egal
          "stylers": [{ "visibility": "on" }]
        },{
          "featureType": "water", // Seen in blau
          "stylers": [{ "visibility": "on" }]
        }
    ]
  };
  planMapType?: google.maps.ImageMapType;
  plan = true;

  currentTrack?: Track;
  showAsTrack?: Track;
  currentNavigation?: Navigation;
  positionMarker?: google.maps.Marker;
  private movementMarker?: google.maps.Marker;
  currentTime = 0;
  updatePosition = true;
  currentVideo?: string;
  currentCoords?: Coords;
  private lookDrag?: { x: number; y: number; yaw: number; pitch: number };
  private mapFollowPausedUntil = 0;
  private manualLookUntil = 0;
  private smoothedYaw: number | null = null;
  private targetYaw: number | null = null;
  private lastYawFrameTime = 0;
  private yawAnimationFrame = 0;

  autoMode = true;
  videoMode?: VideoMode;

  randomDest?: number | string;
  private manualNavigationUntil = 0;

  currentLinksLeft?: LinkItem[];
  currentLinksRight?: LinkItem[];
  allLinks?: LinkItem[];

  public showTitle1 = true;
  public showMinMaxEle = true;
  public portrait = false;
  public debugOverlayEnabled = !environment.production;
  public clickedMapCoords?: { lat: number; lng: number };

  constructor(private route: ActivatedRoute, private router: Router, public trackService: TrackService, private breakpointObserver: BreakpointObserver, @Inject(DOCUMENT) public document: Document, private ngZone: NgZone) { }

  ngOnInit(): void {
    this.breakpointObserver.observe(["(min-width: 1250px)"]).subscribe(result => this.showTitle1 = result.matches);
    this.breakpointObserver.observe(["(min-width: 1570px)"]).subscribe(result => this.showMinMaxEle = result.matches);
    this.breakpointObserver.observe(["(max-aspect-ratio: 5/4)"]).subscribe(result => this.portrait = result.matches);
  }

  ngAfterViewInit(): void {

    this.ngZone.runOutsideAngular(() => {
      this.yawAnimationFrame = requestAnimationFrame(time => this.animateTrackDirection(time));
    });

    this.setupMapType();

    google.maps.event.addListener(this.googleMap.googleMap!, "drag", () => {
      this.mapFollowPausedUntil = Date.now() + 5000;
    });

    this.route.paramMap.subscribe(params => {
      const track = this.trackService.tracksById[params.get('id')!];
      this.currentTime = params.has('t') ? +params.get('t')! : (track.start || 0);
      var mode = params.get('m') as VideoMode;
      if (mode == null || Object.values(VideoMode).indexOf(mode) < 0) mode = VideoMode.pip;
      mode = this.getAvailableVideoMode(mode, track);
      //console.log("starting" + track.nr + "@" + this.currentTime);
      if (this.currentTrack?.nr != track.nr || this.videoMode != mode)
      {
        let highlightTrack = this.currentTrack?.highlight ? this.trackService.tracksById[this.currentTrack?.highlight] : undefined;
        if (this.currentTrack?.polyline) this.setWeight(this.currentTrack, WEIGHT);
        if (highlightTrack?.polyline) this.setWeight(highlightTrack, WEIGHT);
        this.currentTrack = track;
        highlightTrack = this.currentTrack?.highlight ? this.trackService.tracksById[this.currentTrack?.highlight] : undefined;
        if (this.currentTrack.polyline) this.setWeight(this.currentTrack, WEIGHT_CURRENT);
        if (highlightTrack?.polyline) this.setWeight(highlightTrack, WEIGHT_CURRENT);
        this.videoMode = mode;
        this.smoothedYaw = null;
        this.targetYaw = null;
        this.lastYawFrameTime = 0;
        this.manualLookUntil = 0;
        if (this.youtubePlayer && this.isVideo) this.currentVideo = this.youtubePlayer.videoId = this.videoMode == VideoMode._360 ? this.currentTrack.video : this.videoMode == VideoMode.back ? this.currentTrack.videoBack : this.currentTrack.video2D;
        if (this.youtubePlayer2 && this.isVideo && this.videoMode == VideoMode.pip) this.youtubePlayer2.videoId = this.currentTrack.videoBack;
        const links = (this.getAllLinksFrom(false, this.currentTime + 10) || []).map(l => l.nr).concat([track.nr]);
        this.randomDest = links[Math.random() * links.length | 0];
        console.log("currentVideo " + this.currentVideo + " randomDest " + this.randomDest + " " + JSON.stringify(links));
      }
      if (this.youtubePlayer && this.isVideo) 
      {
        this.youtubePlayer.seekTo(this.currentTime, true);
        if (YT && YT.PlayerState) this.youtubePlayer.playVideo();
      }
      this.syncPlayer2();
      this.updateVideoPosition(this.currentTime);
    })

    interval(250).subscribe(() => {
      if (this.isVideo)
      {
        if (this.youtubePlayer.getPlayerState() == YT.PlayerState.PLAYING) 
        {
          this.updateVideoPosition(this.youtubePlayer.getCurrentTime());
          if (this.ended) 
          {
            this.youtubePlayer.pauseVideo();
            if (this.youtubePlayer2) this.youtubePlayer2.pauseVideo();
            if (this.autoMode) this.navigateToRandomLink();
          }
        }
      }
      else
      {
        if (this.currentTrack?.navigation && this.currentTime > this.currentTrack.navigation![this.currentTrack.navigation.length - 1].timeDiff)
          this.navigateToRandomLink();
        else
          this.updateVideoPosition(this.currentTime + 0.25);
      }
    })
  }

  ngOnDestroy(): void
  {
    if (this.yawAnimationFrame) cancelAnimationFrame(this.yawAnimationFrame);
  }

  public setupMapType()
  {
    const options = this.plan ? this.trackService.planOptions! : this.trackService.mapOptions!;
    if (this.plan && !this.planMapType) 
    {
      this.planMapType = new google.maps.ImageMapType({
        name: "plan",
        getTileUrl: function(coord, zoom) {
          const scale = 1 << (zoom - 1);
          coord.x -= scale; coord.y -= scale;
          const sizeX = options.maxTileX! >> (20 - zoom);
          const sizeY = options.maxTileY! >> (20 - zoom);
          return (coord.x < 0 || coord.x > sizeX || coord.y < 0 || coord.y > sizeY) ? null :
            options.tileUrl!.replace("{z}", ""+zoom).replace("{x}", ""+coord.x.toString()).replace("{y}", ""+coord.y);
        },
        tileSize: new google.maps.Size(256, 256),
        minZoom: options.minZoom,
        maxZoom: options.maxZoom
      });
      this.googleMap.googleMap?.mapTypes.set("plan", this.planMapType);
    }
    this.mapOptions.maxZoom = options.maxZoom,
    this.mapOptions.minZoom = options.minZoom,
    this.mapOptions.restriction = options.restriction;
    this.googleMap.googleMap?.setOptions(this.mapOptions);
    this.googleMap.googleMap?.setMapTypeId(this.plan ? "plan" : "hybrid");
    this.googleMap.googleMap?.setZoom(options.zoom);
    this.googleMap.googleMap?.setCenter(options.center!)
    this.updateMovementMarker();

    for (var i = this.trackService.tracks.length -1; i >= 0; i--)
    {
      const track = this.trackService.tracks[i];
      const coords = this.plan ? track.planCoordsTrackOnly : track.coordsTrackOnly;
      if (coords && track.color)
      {
        if (track.polyline) track.polyline.setMap(null);
        track.polyline = new google.maps.Polyline({
          path: coords,
          strokeColor: track.color,
          strokeOpacity: track.dashed ? 0 : 1,
          clickable: !track.disabled,
          map: this.googleMap.googleMap!
        });
        if (!track.disabled) {
          google.maps.event.addListener(track.polyline, "mouseover", () => {this.setWeight(track, WEIGHT_SELECTED);});
          google.maps.event.addListener(track.polyline, "mouseout", () => {this.setWeight(track, (track.nr == this.currentTrack?.nr || track.nr == this.currentTrack?.highlight) ? WEIGHT_CURRENT : WEIGHT);});
          google.maps.event.addListener(track.polyline, "click", (data:any) => {
            this.onManualNavigation();
            console.log(JSON.stringify(data.latLng));
            this.router.navigate(this.getRouteLatLng(track.nr, data.latLng, this.plan));
          });
        }
      }
      if (track.planCoordsNoSpline && !environment.production && this.plan)
      {
        if (track.polylineNoSpline) track.polylineNoSpline.setMap(null);
        track.polylineNoSpline = new google.maps.Polyline({
          path: track.planCoordsNoSpline,
          strokeColor: track.color,
          clickable: false,
          map: this.googleMap.googleMap!
        });
      }
      this.setWeight(track, WEIGHT);
      if (track.labelMarker) track.labelMarker.setMap(null);
      const labelPosition = this.plan ? track.planLabelPosition : track.labelPosition;
      if (labelPosition) track.labelMarker = new google.maps.Marker({
        position: labelPosition,
        icon: {url: track.image, scaledSize: new google.maps.Size(22, 22), anchor: new google.maps.Point(11, 11)},
        clickable: false,
        map: this.googleMap.googleMap!
      });
      /*
      if (track.navigation)
        for (const n of track.navigation.filter(n => n.links && n.links.length > 0)) 
        {
          const t = n.timeDiff; //(n.timeDiff + n.nextTimeDiff!) / 2;
          const pos = plan ? this.trackService.getCoordsByCoordsAndTimeDiff(t, track.planCoords) : this.trackService.getCoordsByTimeDiff(track, t);
          new google.maps.Marker({
            position: pos,
            clickable: false,
            opacity: 0.5,
            label: ""+track.nr+"->"+n.links![0].nr+"@"+t,
            map: this.googleMap.googleMap!
          });
          for (const l of n.links!)
          {
            const t2 = (l.offset == null ? this.trackService.tracksById[l.nr].start! : l.offset!) + (l.moving ? t : 0);
            const pos2 = plan ? this.trackService.getCoordsByCoordsAndTimeDiff(t2, this.trackService.tracksById[l.nr].planCoords) : this.trackService.getCoordsByTimeDiff(this.trackService.tracksById[l.nr], t2);
            google.maps.event.addListener(new google.maps.Polyline(
            {
              path: [pos!, pos2!],
              strokeColor: "pink",
              map: this.googleMap.googleMap!
            }), "click", () => {console.log(""+track.nr+"->"+l.nr+"@"+t+"->"+t2)});
          }
        }*/
    }
    
    if (this.positionMarker) this.positionMarker.setMap(null);
    this.positionMarker = new google.maps.Marker({
      position: this.currentTrack ? this.trackService.getCoordsByTimeDiff(this.currentTrack!, this.currentTime) : options.center, 
      map: this.googleMap.googleMap!
    })
  }

  public get rotation()
  {
    return (this.youtubePlayer as any)?._player?.playerInfo?.sphericalProperties?.yaw;
  }

  public get rotationCalibration()
  {
    const bearing = this.movementBearing;
    if (!bearing) return;
    return ((this.youtubePlayer as any)?._player?.playerInfo?.sphericalProperties?.yaw + bearing) % 360.0;
  }

  public onMapClick(event: google.maps.MapMouseEvent): void
  {
    if (environment.production) return;
    const coords = event.latLng;
    if (coords) 
    {
      navigator.clipboard.writeText(JSON.stringify(event.latLng));
      console.log(JSON.stringify(event.latLng));
      this.clickedMapCoords = { lat: coords.lat(), lng: coords.lng() };
    }
  }

  public startLook(event: PointerEvent)
  {
    if (this.videoMode !== VideoMode._360 || !this.youtubePlayer || event.button !== 0) return;
    const view = (this.youtubePlayer as any)._player?.getSphericalProperties?.() || {};
    this.lookDrag = { x: event.clientX, y: event.clientY, yaw: view.yaw || 0, pitch: view.pitch || 0 };
    this.manualLookUntil = Date.now() + 5000;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  public moveLook(event: PointerEvent)
  {
    if (!this.lookDrag || !this.youtubePlayer) return;
    const player = (this.youtubePlayer as any)._player;
    const view = player?.getSphericalProperties?.() || {};
    player?.setSphericalProperties?.({
      yaw: this.lookDrag.yaw - (event.clientX - this.lookDrag.x) * 0.25,
      pitch: Math.max(-90, Math.min(90, this.lookDrag.pitch + (event.clientY - this.lookDrag.y) * 0.25)),
      fov: view.fov || 100
    });
  }

  public endLook(event: PointerEvent)
  {
    this.lookDrag = undefined;
    this.manualLookUntil = Date.now() + 5000;
    const player = (this.youtubePlayer as any)?._player;
    const view = player?.getSphericalProperties?.() || {};
    if (typeof view.yaw === 'number') this.smoothedYaw = this.normalizeYaw(view.yaw);
    this.lastYawFrameTime = 0;
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
  }

  private getDashedLine(weight: number)
  {
    return [ {icon: {
      path: "M 0,-1 0,1",
      strokeOpacity: 1,
      scale: weight + 2,
    }, offset: "0", repeat: "20px"} ];
  }

  private setWeight(track: Track, weight: number)
  {
    track?.polyline?.setOptions(track.dashed ? {icons: this.getDashedLine(weight)} : {strokeWeight: weight * 2});
    track?.polylineNoSpline?.setOptions({strokeWeight: weight - 1});
  }

  public onStateChange(event: YT.OnStateChangeEvent)
  {
    //console.log('stateChange ' + event.data);
    if (event.data == YT.PlayerState.UNSTARTED || event.data == YT.PlayerState.CUED) {
      this.startVideo();
    }
    // (event.data == YT.PlayerState.PLAYING) this.updateVideoPosition(this.youtubePlayer.getCurrentTime());
    if (event.data == YT.PlayerState.ENDED && this.autoMode) {
      this.navigateToRandomLink();
    }
    this.syncPlayer2();
    if (this.volumeSlider) this.volumeSlider.value = this.youtubePlayer.isMuted() ? 0 : this.youtubePlayer.getVolume();
    this.positionSlider.max = this.youtubePlayer.getDuration() - 2;
  }

  public onReady(event: YT.PlayerEvent)
  {
    //console.log('ready');
    this.startVideo();
  }

  private startVideo()
  {
    this.youtubePlayer.seekTo(this.currentTime, true);
    this.youtubePlayer.playVideo();
    this.syncPlayer2();
  }

  private updateVideoPosition(time: number)
  {
    this.currentTime = time;
    this.currentNavigation = this.trackService.getNavigationByTimeDiff(this.currentTrack!, time);
    this.showAsTrack = this.currentNavigation?.showAs ? this.trackService.tracksById[this.currentNavigation!.showAs!] : this.currentTrack;
    this.currentCoords = this.trackService.getCoordsByTimeDiff(this.currentTrack!, time);
    this.followTrackDirection();
    //console.log(time + " " + JSON.stringify(this.currentCoords) + " " + JSON.stringify(this.currentNavigation));
    if (this.currentCoords?.ele && this.eleSlider) this.eleSlider.value = Math.trunc(this.currentCoords.ele);
    if (this.plan) this.currentCoords = this.trackService.getCoordsByCoordsAndTimeDiff(time, this.currentTrack!.planCoords);
    if (this.currentCoords) 
    {
      this.positionMarker?.setPosition(this.currentCoords);
      this.updateMovementMarker(this.trackService.getCoordsByTimeDiff(this.currentTrack!, time));
      if (Date.now() >= this.mapFollowPausedUntil) this.googleMap.googleMap?.setCenter(this.currentCoords);
    }
    if (this.positionSlider && this.updatePosition) this.positionSlider.value = time;
    this.currentLinksLeft = this.getCurrentLinks("left").reverse();
    this.currentLinksRight = this.getCurrentLinks("right");
    this.allLinks = undefined;
  }

  public get movementBearing(): number | undefined
  {
    if (!this.currentTrack) return;
    const behind = this.trackService.getCoordsByTimeDiff(this.currentTrack, Math.max(0, this.currentTime - 1.5));
    const ahead = this.trackService.getCoordsByTimeDiff(this.currentTrack, this.currentTime + 0.5);
    if (!behind || !ahead) return;
    const toRad = Math.PI / 180;
    const lat1 = behind.lat * toRad;
    const lat2 = ahead.lat * toRad;
    const deltaLng = (ahead.lng - behind.lng) * toRad;
    if (Math.abs(deltaLng) + Math.abs(lat2 - lat1) < 1e-8) return;
    return Math.atan2(
      Math.sin(deltaLng) * Math.cos(lat2),
      Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng)
    ) / toRad;
  }

  private updateMovementMarker(position?: Coords): void
  {
    if (environment.production || this.plan || !this.googleMap?.googleMap) {
      this.movementMarker?.setMap(null);
      return;
    }

    const bearing = this.movementBearing;
    if (!position || bearing == null) {
      this.movementMarker?.setMap(null);
      return;
    }

    const distance = 100;
    const earthRadius = 6371000;
    const toRad = Math.PI / 180;
    const toDeg = 180 / Math.PI;
    const angularDistance = distance / earthRadius;
    const bearingRad = bearing * toRad;
    const lat1 = position.lat * toRad;
    const lng1 = position.lng * toRad;
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angularDistance) +
      Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearingRad)
    );
    const lng2 = lng1 + Math.atan2(
      Math.sin(bearingRad) * Math.sin(angularDistance) * Math.cos(lat1),
      Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2)
    );
    const markerPosition = { lat: lat2 * toDeg, lng: lng2 * toDeg };

    if (!this.movementMarker) {
      this.movementMarker = new google.maps.Marker({
        clickable: false,
        title: "Bewegungsrichtung (100 m voraus)",
        icon: {
          path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
          scale: 6,
          fillColor: "#ff3d00",
          fillOpacity: 1,
          strokeColor: "#ffffff",
          strokeWeight: 2
        },
        map: this.googleMap.googleMap
      });
    } else {
      this.movementMarker.setMap(this.googleMap.googleMap);
    }
    this.movementMarker.setPosition(markerPosition);
    this.movementMarker.setIcon({
      path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
      rotation: ((bearing % 360) + 360) % 360,
      scale: 6,
      fillColor: "#ff3d00",
      fillOpacity: 1,
      strokeColor: "#ffffff",
      strokeWeight: 2
    });
  }

  private followTrackDirection(): void
  {
    if (this.videoMode !== VideoMode._360 || this.lookDrag || Date.now() < this.manualLookUntil || !this.currentTrack?.coords?.length) return;
    const player = (this.youtubePlayer as any)?._player;
    if (!player?.setSphericalProperties) return;
    const bearing = this.movementBearing;
    if (!bearing) return;
    // YouTube yaw increases to the left; compass bearing increases clockwise.
    const rotation = this.trackService.getRotationByTimeDiff(this.currentTrack, this.currentTime) || 0;
    this.targetYaw = this.normalizeYaw(rotation - bearing);
    const view = player.getSphericalProperties?.() || {};
    if (this.smoothedYaw === null) this.smoothedYaw = this.normalizeYaw(typeof view.yaw === 'number' ? view.yaw : 0);
  }

  private animateTrackDirection(timestamp: number): void
  {
    if (this.videoMode === VideoMode._360 && !this.lookDrag && Date.now() >= this.manualLookUntil && this.targetYaw !== null) {
      const player = (this.youtubePlayer as any)?._player;
      if (player?.setSphericalProperties) {
        const view = player.getSphericalProperties?.() || {};
        if (this.smoothedYaw === null) this.smoothedYaw = this.normalizeYaw(typeof view.yaw === 'number' ? view.yaw : 0);
        const deltaSeconds = this.lastYawFrameTime ? Math.min((timestamp - this.lastYawFrameTime) / 1000, 0.1) : 1 / 60;
        const shortestTurn = ((this.targetYaw - this.smoothedYaw + 540) % 360) - 180;
        const blend = 1 - Math.exp(-deltaSeconds / 0.1);
        this.smoothedYaw = this.normalizeYaw(this.smoothedYaw + shortestTurn * blend);
        player.setSphericalProperties({ yaw: this.smoothedYaw, pitch: 0, fov: view.fov || 100 });
      }
    }
    this.lastYawFrameTime = timestamp;
    this.yawAnimationFrame = requestAnimationFrame(time => this.animateTrackDirection(time));
  }

  private normalizeYaw(yaw: number): number
  {
    return ((yaw % 360) + 360) % 360;
  }

  private getLinkItems(links: Link[], keepPos: boolean): LinkItem[]
  {
    return links.map(link => { 
      const t = this.trackService.tracksById[link.showAs || link.nr];
      return {
        nr: link.nr,
        route: keepPos ? 
          this.getRouteLatLng(link.nr, this.plan ? this.trackService.getCoordsByTimeDiff(this.currentTrack!, this.currentTime) : this.currentCoords, false) : 
          this.getRoute(link.nr),
        image: t.image,
        position: link.position,
        title: t.title,
        subtitle: t.subtitle,
        disabled: t.disabled
      };
    });
  }

  private getRoute(nr: number | string, time?: number, videoMode?: VideoMode)
  {
    const track = this.trackService.tracksById[nr];
    const params = {} as any;
    if (time) params.t = time;
    params.m = videoMode || this.route.snapshot.params["m"] || this.videoMode;
    return (['/' + (track.navigate || nr)] as any[]).concat(params.size == 0 ? [] : [params]);
  }

  private getRouteLatLng(nr: number | string, latLng?: google.maps.LatLng | google.maps.LatLngLiteral, plan?: boolean, videoMode?: VideoMode)
  {
    const track = this.trackService.tracksById[nr];
    let time: number | undefined;
    if (latLng)
    {
      if (plan)
        time = this.trackService.getClosestCoords(latLng, track.planCoordsTrackOnly)?.timeDiff;
      else
        time = this.trackService.convertTimeDiffFromRT(track.navigate ? this.trackService.tracksById[track.navigate] : track, 
          this.trackService.getClosestCoords(latLng, track.coordsTrackOnly)?.timeDiff!);
      if (!time || time < 0) time = 0;
    }
    return this.getRoute(nr, time, videoMode);
  }

  public getCurrentLinks(position?: string)
  {
   return this.getLinkItems((this.currentNavigation?.links||[]).filter(link => position == null || link.position == position), true).filter(link => {
     if (Date.now() >= this.manualNavigationUntil && this.autoMode && link.nr == this.randomDest && this.currentTime > this.currentNavigation!.timeDiff + 3) 
     {
       this.randomDest = undefined;
       this.router.navigate(link.route);
     }
     return true;
   });
  }

  public navigateToRandomLink()
  {
    if (Date.now() < this.manualNavigationUntil) return;
    console.log("navigateToRandomLink");
    const links = this.getCurrentLinks();
    if (links) this.router.navigate(links[Math.random() * links.length | 0].route);
  }

  public onManualNavigation(): void
  {
    // Keep auto navigation from overriding the user's choice at the next nearby branch.
    this.manualNavigationUntil = Date.now() + 20000;
  }

  public getAllLinks()
  {
    if (!this.allLinks) this.allLinks = this.getAllLinksFrom(true);
    return this.allLinks;
  }

  public getAllLinksFrom(includeDisabled: boolean, start?: number)
  {
    const keys = new Set<string | number>();
    return this.currentTrack?.navigation?.
      filter(n => start == null || n.timeDiff >= start).
      flatMap(n => this.getLinkItems(n.links || [], false)).filter(l => includeDisabled || !l.disabled).filter(l => keys.size != keys.add(l.nr).size)
  }

  public onLinkMouseOver(id: string | number)
  {
    const track = this.trackService.tracksById[id];
    this.setWeight(track, WEIGHT_SELECTED);
  }

  public onLinkMouseOut(id: string | number)
  {
    const track = this.trackService.tracksById[id];
    this.setWeight(track, (track.nr == this.currentTrack?.nr || track.nr == this.currentTrack?.highlight) ? WEIGHT_CURRENT : WEIGHT);
  }

  public get isFullscreen()
  {
    return !!document.fullscreenElement;
  }

  public onChangeFullscreen()
  {
    if (this.isFullscreen)
      document.exitFullscreen();
    else
      this.componentContainer.nativeElement.requestFullscreen();
  }

  public get isVideo()
  {
    return /*false;//*/ !!this.currentTrack?.video || !!this.currentTrack?.video2D || !!this.currentTrack?.videoBack;
  }

  public get playing()
  {
    return /*true;//*/ this.isVideo && this.youtubePlayer && YT && YT.PlayerState && this.youtubePlayer.getPlayerState() == YT.PlayerState.PLAYING;
  }

  public get ended()
  {
    return this.isVideo && this.youtubePlayer && YT && YT.PlayerState && 
      (this.youtubePlayer.getPlayerState() == YT.PlayerState.ENDED || this.youtubePlayer.getCurrentTime() >= this.youtubePlayer.getDuration() - 2);
  }

  public onPlayPause()
  {
    if (this.playing)
      this.youtubePlayer.pauseVideo();
    else if (!this.ended)
      this.youtubePlayer.playVideo();
    this.syncPlayer2();
  }

  public onChangeVolume()
  {
    if (this.volumeSlider!.value == 0)
      this.youtubePlayer.mute();
    else
    {
      this.youtubePlayer.setVolume(this.volumeSlider!.value);
      this.youtubePlayer.unMute();
    }
  }

  public onMuteButton()
  {
    if (this.volumeSlider!.value != 0)
    {
      this.youtubePlayer.mute();
      this.volumeSlider!.value = 0;
    }
    else
    {
      this.youtubePlayer.unMute();
      this.volumeSlider!.value = this.youtubePlayer.getVolume();
    }
  }

  public formatTime(time?: number)
  {
    if (time == null) return "";
    const minutes = time / 60 >> 0;
    const seconds = time % 60 >> 0;
    return minutes + ":" + (seconds < 10 ? "0" : "") + seconds;
  }

  public onChangePosition()
  {
    this.updatePosition = true;
    this.youtubePlayer.seekTo(this.positionSlider.value, true);
    this.syncPlayer2();
    this.updateVideoPosition(this.positionSlider.value);
  }

  public onInputPosition()
  {
    this.updatePosition = false;
  }

  public onChangeSpeed(event: MatSelectChange)
  {
    this.youtubePlayer.setPlaybackRate(event.value);
    this.syncPlayer2();
  }

  public get availableVideoModes()
  {
    return Object.values(VideoMode).filter(m => this.isVideoModeAvailable(m));
  }

  private getAvailableVideoMode(preferredMode: VideoMode, track?: Track): VideoMode
  {
    if (this.isVideoModeAvailable(preferredMode, track)) return preferredMode;
    return Object.values(VideoMode).find(mode => this.isVideoModeAvailable(mode, track)) || preferredMode;
  }

  public isVideoModeAvailable(mode: VideoMode, track?: Track)
  {
    if (track == null) track = this.currentTrack;
    switch(mode)
    {
      case VideoMode._360: return !!track?.video;
      case VideoMode.front: return !!track?.video2D;
      case VideoMode.back: return !!track?.videoBack;
      case VideoMode.pip: return !!track?.video2D && !!track?.videoBack;
    }
  }

  public getVideoModeIcon(mode: VideoMode)
  {
    switch(mode)
    {
      case VideoMode._360: return "360";
      case VideoMode.front: return "video_camera_back";
      case VideoMode.back: return "video_camera_front";
      case VideoMode.pip: return "picture_in_picture";
    }
  }

  public getVideoModeText(mode: VideoMode)
  {
    switch(mode)
    {
      case VideoMode._360: return "360°";
      case VideoMode.front: return "Fahrtrichtung";
      case VideoMode.back: return "Gegenrichtung";
      case VideoMode.pip: return "Bild im Bild";
    }
  }

  public onChangeVideoMode(event: MatSelectChange)
  {
    this.router.navigate(this.getRoute(this.currentTrack!.nr!, this.currentTime, event.value));
  }

  public syncPlayer2()
  {
    if (!this.youtubePlayer2) return;
    this.youtubePlayer2.mute();
    if (this.playing)
    {
      this.youtubePlayer2.seekTo(this.youtubePlayer.getCurrentTime(), true);
      this.youtubePlayer2.playVideo();
    }
    else
      this.youtubePlayer2.pauseVideo();
    if (this.youtubePlayer) this.youtubePlayer2.setPlaybackRate(this.youtubePlayer.getPlaybackRate());
  }
}

